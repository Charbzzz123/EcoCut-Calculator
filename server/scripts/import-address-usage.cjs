const { createHash } = require('node:crypto');
const { parseArgs } = require('node:util');
const Database = require('better-sqlite3');
const { Client } = require('pg');
const {
  readBackupManifest,
  verifyBackupStore,
} = require('./sqlite-archive.cjs');

const keyPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const companyPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const monthPattern = /^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/;
const metrics = new Set(['autocomplete_requests', 'place_details_requests']);

class ImportError extends Error {}

function checkMapping({ companyId, accountKey, sourceId }) {
  if (
    !companyPattern.test(companyId ?? '') ||
    !keyPattern.test(accountKey ?? '') ||
    !keyPattern.test(sourceId ?? '')
  ) {
    throw new ImportError(
      'Provide an explicit company UUID, account key and stable source ID.',
    );
  }
}

function readAddressSnapshot(archivePath) {
  try {
    const manifest = readBackupManifest(archivePath);
    const stores = manifest.databases.map(({ name }) => ({
      name,
      ...verifyBackupStore(archivePath, manifest, name),
    }));
    const address = stores.find(({ name }) => name === 'address-usage');
    const database = new Database(address.filePath, {
      readonly: true,
      fileMustExist: true,
    });
    try {
      const versions = database
        .prepare(
          "SELECT version FROM ecocut_schema_migrations WHERE namespace = 'address-usage' ORDER BY version",
        )
        .pluck()
        .all();
      if (versions.length !== 1 || versions[0] !== 1) {
        throw new ImportError(
          'Unsupported address usage snapshot schema version.',
        );
      }
      const rows = database
        .prepare(
          'SELECT month_key, metric, count, updated_at FROM address_usage ORDER BY month_key, metric',
        )
        .all();
      const seen = new Set();
      for (const { month_key, metric, count, updated_at } of rows) {
        const timestamp = new Date(updated_at);
        const key = month_key + '/' + metric;
        if (
          !monthPattern.test(month_key) ||
          !metrics.has(metric) ||
          !Number.isSafeInteger(count) ||
          count < 0 ||
          typeof updated_at !== 'string' ||
          !Number.isFinite(timestamp.getTime()) ||
          timestamp.toISOString() !== updated_at ||
          seen.has(key)
        ) {
          throw new ImportError(
            'Address usage snapshot contains an unsupported counter row.',
          );
        }
        seen.add(key);
      }
      return { snapshotHash: address.sha256, rows };
    } finally {
      database.close();
    }
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError(
      'Could not verify the SQLite backup manifest, checksums or database schema.',
    );
  }
}

const hashRows = (rows) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        rows.map(({ month_key, metric, count, updated_at }) => [
          month_key,
          metric,
          Number(count),
          new Date(updated_at).toISOString(),
        ]),
      ),
    )
    .digest('hex');

async function importAddressUsage(client, mapping, snapshot) {
  checkMapping(mapping);
  const { companyId, accountKey, sourceId } = mapping;
  const { snapshotHash, rows } = snapshot;
  const rowsHash = hashRows(rows);
  await client.query('BEGIN');
  try {
    const login = await client.query(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = session_user',
    );
    if (login.rows[0]?.rolsuper || login.rows[0]?.rolbypassrls) {
      throw new ImportError('Use the restricted import login.');
    }
    await client.query('SET LOCAL ROLE ecogrand_usage_import');
    await client.query("SELECT set_config('crm.company_id', $1, true)", [
      companyId,
    ]);
    const binding = await client.query(
      `SELECT id FROM crm_usage.address_accounts
       WHERE company_id = $1 AND provider = 'google' AND account_key = $2 AND legacy_source_id = $3`,
      [companyId, accountKey, sourceId],
    );
    const accountId = binding.rows[0]?.id;
    if (!accountId)
      throw new ImportError(
        'No approved company, account and source binding matches.',
      );

    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      ['crm_usage.address_import:' + accountId],
    );
    const readCounters = () =>
      client.query(
        `SELECT month_key, metric, count, updated_at FROM crm_usage.address_monthly
       WHERE company_id = $1 AND account_id = $2 ORDER BY month_key, metric`,
        [companyId, accountId],
      );
    const ledger = await client.query(
      `SELECT snapshot_sha256, rows_sha256, row_count FROM crm_usage.address_imports
       WHERE company_id = $1 AND account_id = $2`,
      [companyId, accountId],
    );
    const prior = ledger.rows[0];
    const target = await readCounters();
    if (prior) {
      if (
        prior.snapshot_sha256 !== snapshotHash ||
        prior.rows_sha256 !== rowsHash ||
        prior.row_count !== target.rowCount ||
        hashRows(target.rows) !== rowsHash
      ) {
        throw new ImportError(
          'Snapshot or imported counters changed. Review before any further import.',
        );
      }
      await client.query('COMMIT');
      return { status: 'unchanged', rows: rows.length };
    }
    if (target.rowCount !== 0)
      throw new ImportError(
        'Target already has counters without an import record.',
      );

    await client.query(
      `INSERT INTO crm_usage.address_monthly (company_id, account_id, month_key, metric, count, updated_at)
       SELECT $1, $2, month_key, metric, count, updated_at
       FROM jsonb_to_recordset($3::jsonb) AS r(month_key text, metric text, count bigint, updated_at timestamptz)`,
      [companyId, accountId, JSON.stringify(rows)],
    );
    const inserted = await readCounters();
    if (
      inserted.rowCount !== rows.length ||
      hashRows(inserted.rows) !== rowsHash
    ) {
      throw new ImportError('Imported counters do not match the snapshot.');
    }
    await client.query(
      `INSERT INTO crm_usage.address_imports (company_id, account_id, snapshot_sha256, rows_sha256, row_count)
       VALUES ($1, $2, $3, $4, $5)`,
      [companyId, accountId, snapshotHash, rowsHash, rows.length],
    );
    await client.query('COMMIT');
    return { status: 'imported', rows: rows.length };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main(args) {
  const { values } = parseArgs({
    args,
    options: {
      backup: { type: 'string' },
      company: { type: 'string' },
      account: { type: 'string' },
      source: { type: 'string' },
      apply: { type: 'boolean' },
    },
  });
  if (!values.backup)
    throw new ImportError(
      'Use --backup <directory> with --company, --account and --source.',
    );
  const mapping = {
    companyId: values.company,
    accountKey: values.account,
    sourceId: values.source,
  };
  checkMapping(mapping);
  const snapshot = readAddressSnapshot(values.backup);
  if (!values.apply) return { status: 'preflight', rows: snapshot.rows.length };
  const connectionString = process.env.ECOGRAND_ADDRESS_IMPORT_DATABASE_URL;
  if (!connectionString)
    throw new ImportError(
      'The restricted import database connection is missing.',
    );
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 10000,
    statement_timeout: 60000,
  });
  try {
    await client.connect();
    return await importAddressUsage(client, mapping, snapshot);
  } finally {
    await client.end();
  }
}

module.exports = { importAddressUsage, readAddressSnapshot };

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (report) => console.log(JSON.stringify(report)),
    (error) => {
      const detail =
        error instanceof ImportError
          ? error.message
          : 'Check the command options and PostgreSQL connection.';
      console.error('Address usage import stopped. ' + detail);
      process.exitCode = 1;
    },
  );
}

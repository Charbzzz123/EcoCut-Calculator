const { parseArgs } = require('node:util');
const { Client } = require('pg');
const {
  EntriesImportError,
  readEntriesSnapshot,
} = require('./entries-snapshot.cjs');

const tables = {
  clients: 'id text, legacy_key text, contact jsonb',
  opportunities:
    'id text, client_id text, sales_status text, created_at timestamptz, status_changed_at timestamptz, accepted_at timestamptz, legacy_entry jsonb',
  jobs: 'opportunity_id text, calendar jsonb, execution jsonb',
};

function checkMapping({ companyId, sourceId }) {
  if (
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(companyId ?? '') ||
    !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(sourceId ?? '')
  ) {
    throw new EntriesImportError(
      'Provide an explicit company UUID and approved source ID.',
    );
  }
}

function report(status, snapshot) {
  return {
    status,
    ...Object.fromEntries(
      Object.keys(tables).map((table) => [table, snapshot[table].length]),
    ),
  };
}

async function reconcile(client, companyId, snapshot, isReplay) {
  for (const [table, types] of Object.entries(tables)) {
    const columns = types
      .split(', ')
      .map((field) => field.split(' ')[0])
      .join(', ');
    const target = 'crm_entries.' + table;
    const incoming =
      'SELECT * FROM jsonb_to_recordset($2::jsonb) AS r(' + types + ')';
    const params = [companyId, JSON.stringify(snapshot[table])];
    if (!isReplay) {
      const existing = await client.query(
        'SELECT EXISTS (SELECT FROM ' +
          target +
          ' WHERE company_id = $1) AS present',
        [companyId],
      );
      if (existing.rows[0].present)
        throw new EntriesImportError(
          'Target already has data in ' + table + '.',
        );
      await client.query(
        'INSERT INTO ' +
          target +
          ' (company_id, ' +
          columns +
          ') SELECT $1, r.* FROM (' +
          incoming +
          ') AS r',
        params,
      );
    }
    const comparison = await client.query(
      'WITH expected AS (' +
        incoming +
        '), actual AS (SELECT ' +
        columns +
        ' FROM ' +
        target +
        ' WHERE company_id = $1) ' +
        'SELECT EXISTS ((TABLE expected EXCEPT ALL TABLE actual) UNION ALL ' +
        '(TABLE actual EXCEPT ALL TABLE expected)) AS mismatch',
      params,
    );
    if (comparison.rows[0].mismatch)
      throw new EntriesImportError('Imported rows differ in ' + table + '.');
  }
}

async function importEntries(client, mapping, snapshot) {
  checkMapping(mapping);
  const companyId = mapping.companyId.toLowerCase();
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  try {
    const login = await client.query(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = session_user',
    );
    if (login.rows[0]?.rolsuper || login.rows[0]?.rolbypassrls) {
      throw new EntriesImportError('Use the restricted entries import login.');
    }
    await client.query('SET LOCAL ROLE ecogrand_entries_import');
    await client.query("SELECT set_config('crm.company_id', $1, true)", [
      companyId,
    ]);
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      ['crm_entries.import:' + companyId],
    );
    const binding = await client.query(
      'SELECT snapshot_sha256 FROM crm_entries.sources WHERE company_id = $1 AND source_id = $2',
      [companyId, mapping.sourceId],
    );
    if (!binding.rowCount)
      throw new EntriesImportError(
        'No approved company and source binding matches.',
      );
    const ledger = await client.query(
      'SELECT snapshot_sha256 FROM crm_entries.imports WHERE company_id = $1',
      [companyId],
    );
    const previous = ledger.rows[0];
    if (previous && previous.snapshot_sha256 !== snapshot.snapshotHash) {
      throw new EntriesImportError(
        'The source snapshot changed. Review before importing again.',
      );
    }
    if (binding.rows[0].snapshot_sha256 !== snapshot.snapshotHash)
      throw new EntriesImportError(
        'The snapshot does not match the approved source binding.',
      );
    await reconcile(client, companyId, snapshot, !!previous);
    if (!previous) {
      await client.query(
        'INSERT INTO crm_entries.imports (company_id, snapshot_sha256) VALUES ($1, $2)',
        [companyId, snapshot.snapshotHash],
      );
    }
    await client.query('COMMIT');
    return report(previous ? 'unchanged' : 'imported', snapshot);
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
      source: { type: 'string' },
      apply: { type: 'boolean' },
    },
  });
  if (!values.backup)
    throw new EntriesImportError(
      'Use --backup <directory> with --company and --source.',
    );
  const mapping = { companyId: values.company, sourceId: values.source };
  checkMapping(mapping);
  const snapshot = readEntriesSnapshot(values.backup);
  if (!values.apply)
    return {
      ...report('preflight', snapshot),
      snapshotSha256: snapshot.snapshotHash,
    };
  const connectionString = process.env.ECOGRAND_ENTRIES_IMPORT_DATABASE_URL;
  if (!connectionString)
    throw new EntriesImportError(
      'The restricted import database connection is missing.',
    );
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 10000,
    statement_timeout: 60000,
  });
  try {
    await client.connect();
    return await importEntries(client, mapping, snapshot);
  } finally {
    await client.end();
  }
}

module.exports = { importEntries };

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (result) => console.log(JSON.stringify(result)),
    (error) => {
      console.error(
        'Entries import stopped. ' +
          (error instanceof EntriesImportError
            ? error.message
            : 'Check the command options and PostgreSQL connection.'),
      );
      process.exitCode = 1;
    },
  );
}

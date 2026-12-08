const { parseArgs } = require('node:util');
const { Client } = require('pg');
const {
  CommunicationsImportError,
  readCommunicationsSnapshot,
} = require('./communications-snapshot.cjs');

const tableColumns = {
  records: {
    kind: 'text',
    legacy_key: 'text',
    client_key: 'text',
    payload: 'jsonb',
  },
  held_dispatches: { campaign_id: 'text', payload: 'jsonb' },
};

function validateMapping({ companyId, sourceId }) {
  if (
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(companyId ?? '') ||
    !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(sourceId ?? '')
  ) {
    throw new CommunicationsImportError(
      'Provide an explicit company UUID and approved source ID.',
    );
  }
}

async function reconcile(client, companyId, name, rows, replay) {
  const fields = Object.entries(tableColumns[name]);
  const columns = fields.map(([column]) => column).join(', ');
  const types = fields.map(([column, type]) => column + ' ' + type).join(', ');
  const table = 'crm_communications.' + name;
  const incoming =
    'SELECT * FROM jsonb_to_recordset($2::jsonb) AS r(' + types + ')';
  const actual =
    'SELECT ' + columns + ' FROM ' + table + ' WHERE company_id = $1';
  const values = [companyId, JSON.stringify(rows)];
  if (!replay) {
    const existing = await client.query(
      'SELECT EXISTS (' + actual + ') AS found',
      [companyId],
    );
    if (existing.rows[0].found)
      throw new CommunicationsImportError(
        'Untracked target rows exist in ' + name + '.',
      );
    await client.query(
      'INSERT INTO ' +
        table +
        ' (company_id, ' +
        columns +
        ') SELECT $1, r.* FROM (' +
        incoming +
        ') r',
      values,
    );
  }
  const result = await client.query(
    'WITH expected AS (' +
      incoming +
      '), actual AS (' +
      actual +
      ') ' +
      'SELECT EXISTS ((TABLE expected EXCEPT ALL TABLE actual) UNION ALL (TABLE actual EXCEPT ALL TABLE expected)) AS mismatch',
    values,
  );
  if (result.rows[0].mismatch)
    throw new CommunicationsImportError(
      'Imported rows differ in ' + name + '.',
    );
}

function report(status, snapshot) {
  const counts = Object.create(null);
  for (const { kind } of snapshot.records)
    counts[kind] = (counts[kind] ?? 0) + 1;
  return { status, heldDispatches: snapshot.held.length, counts };
}

async function importCommunications(client, mapping, snapshot) {
  validateMapping(mapping);
  const companyId = mapping.companyId.toLowerCase();
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
  try {
    const login = await client.query(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = session_user',
    );
    if (login.rows[0]?.rolsuper || login.rows[0]?.rolbypassrls) {
      throw new CommunicationsImportError('Use the restricted import login.');
    }
    await client.query('SET LOCAL ROLE ecogrand_entries_import');
    await client.query("SELECT set_config('crm.company_id', $1, true)", [
      companyId,
    ]);
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      ['crm_communications.import:' + companyId],
    );
    const {
      rows: [binding],
    } = await client.query(
      'SELECT c.snapshot_sha256, c.quo_key, c.hostinger_key FROM crm_communications.sources c ' +
        'JOIN crm_entries.sources e USING (company_id) JOIN crm_entries.imports i USING (company_id) ' +
        'WHERE c.company_id = $1 AND e.source_id = $2 AND i.snapshot_sha256 = $3',
      [companyId, mapping.sourceId, snapshot.entriesHash],
    );
    if (
      !binding ||
      binding.snapshot_sha256 !== snapshot.snapshotHash ||
      snapshot.providers.some((provider) => !binding[provider + '_key'])
    ) {
      throw new CommunicationsImportError(
        'No approved snapshot, provider account and Entries import matches.',
      );
    }
    const ledger = await client.query(
      'SELECT snapshot_sha256 FROM crm_communications.imports WHERE company_id = $1',
      [companyId],
    );
    const previous = ledger.rows[0];
    if (previous && previous.snapshot_sha256 !== snapshot.snapshotHash) {
      throw new CommunicationsImportError('The imported snapshot changed.');
    }
    await reconcile(client, companyId, 'records', snapshot.records, !!previous);
    await reconcile(
      client,
      companyId,
      'held_dispatches',
      snapshot.held,
      !!previous,
    );
    if (!previous) {
      await client.query(
        'INSERT INTO crm_communications.imports (company_id, snapshot_sha256) VALUES ($1, $2)',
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
  const mapping = { companyId: values.company, sourceId: values.source };
  validateMapping(mapping);
  if (!values.backup)
    throw new CommunicationsImportError('Use --backup <directory>.');
  const snapshot = readCommunicationsSnapshot(values.backup);
  if (!values.apply) {
    return {
      ...report('preflight', snapshot),
      snapshotSha256: snapshot.snapshotHash,
      requiredProviders: snapshot.providers,
    };
  }
  const connectionString = process.env.ECOGRAND_ENTRIES_IMPORT_DATABASE_URL;
  if (!connectionString)
    throw new CommunicationsImportError(
      'The restricted import database connection is missing.',
    );
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 10000,
    statement_timeout: 60000,
  });
  try {
    await client.connect();
    return await importCommunications(client, mapping, snapshot);
  } finally {
    await client.end();
  }
}

module.exports = { importCommunications };

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (result) => console.log(JSON.stringify(result)),
    (error) => {
      console.error(
        'Communications import stopped. ' +
          (error instanceof CommunicationsImportError
            ? error.message
            : 'Check the command options, PostgreSQL connection or imported references.'),
      );
      process.exitCode = 1;
    },
  );
}

const { parseArgs } = require('node:util');
const { Client } = require('pg');
const {
  EntriesImportError,
  readEntriesSnapshot,
} = require('./entries-snapshot.cjs');

const { readCrewSnapshot } = require('./crew-snapshot.cjs');

const crewTables = {
  roster: 'id text, hourly_rate numeric, status text, legacy_record jsonb',
  assignments: 'id text, job_id text',
  history:
    'id text, employee_id text, job_id text, assignment_id text, continuity_id text, linked_hours_id text, hours_worked numeric, status text, legacy_record jsonb',
  hours:
    'id text, employee_id text, job_id text, assignment_id text, history_id text, hours numeric, work_date date, source text, legacy_record jsonb',
};

const entryTables = {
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

function report(status, snapshot, tables) {
  return {
    status,
    ...Object.fromEntries(
      Object.keys(tables).map((table) => [table, snapshot[table].length]),
    ),
  };
}

async function reconcile(
  client,
  companyId,
  snapshot,
  isReplay,
  schema,
  tables,
) {
  for (const [table, types] of Object.entries(tables)) {
    const columns = types
      .split(', ')
      .map((field) => field.split(' ')[0])
      .join(', ');
    const target = schema + '.' + table;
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

function importEntries(client, mapping, snapshot) {
  return importCompanySnapshot(client, mapping, snapshot, false);
}

function importCrew(client, mapping, snapshot) {
  return importCompanySnapshot(client, mapping, snapshot, true);
}

async function importCompanySnapshot(client, mapping, snapshot, crew) {
  const schema = crew ? 'crm_crew' : 'crm_entries';
  const tables = crew ? crewTables : entryTables;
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
      'SELECT snapshot_sha256 FROM ' +
        schema +
        '.imports WHERE company_id = $1',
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
    if (crew) {
      const entries = await client.query(
        'SELECT 1 FROM crm_entries.imports WHERE company_id = $1 AND snapshot_sha256 = $2',
        [companyId, snapshot.snapshotHash],
      );
      if (!entries.rowCount)
        throw new EntriesImportError(
          'Import entries from the same approved backup first.',
        );
    }
    await reconcile(client, companyId, snapshot, !!previous, schema, tables);
    if (!previous) {
      await client.query(
        'INSERT INTO ' +
          schema +
          '.imports (company_id, snapshot_sha256) VALUES ($1, $2)',
        [companyId, snapshot.snapshotHash],
      );
    }
    await client.query('COMMIT');
    return report(previous ? 'unchanged' : 'imported', snapshot, tables);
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
      crew: { type: 'boolean' },
    },
  });
  if (!values.backup)
    throw new EntriesImportError(
      'Use --backup <directory> with --company and --source.',
    );
  const mapping = { companyId: values.company, sourceId: values.source };
  checkMapping(mapping);
  const snapshot = values.crew
    ? readCrewSnapshot(values.backup)
    : readEntriesSnapshot(values.backup);
  if (!values.apply)
    return {
      ...report('preflight', snapshot, values.crew ? crewTables : entryTables),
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
    return await importCompanySnapshot(
      client,
      mapping,
      snapshot,
      values.crew === true,
    );
  } finally {
    await client.end();
  }
}

module.exports = { importEntries, importCrew };

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (result) => console.log(JSON.stringify(result)),
    (error) => {
      console.error(
        'Import stopped. ' +
          (error instanceof EntriesImportError
            ? error.message
            : 'Check the command options and PostgreSQL connection.'),
      );
      process.exitCode = 1;
    },
  );
}

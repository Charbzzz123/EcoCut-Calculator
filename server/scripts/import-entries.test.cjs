const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join, dirname } = require('node:path');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { Client } = require('pg');
const { createBackup } = require('./sqlite-archive.cjs');
const { readEntriesSnapshot } = require('./entries-snapshot.cjs');
const { readCrewSnapshot } = require('./crew-snapshot.cjs');
const { importEntries, importCrew } = require('./import-entries.cjs');

const date = '2026-01-02T14:00:00.000Z';
const cut = {
  companyId: '00000000-0000-4000-8000-000000000001',
  sourceId: 'cut',
};
const air = {
  companyId: '00000000-0000-4000-8000-000000000002',
  sourceId: 'air',
};
const entry = (id, overrides = {}) => ({
  id,
  variant: 'warm-lead',
  createdAt: date,
  hedges: {},
  form: {
    firstName: 'Synthetic',
    lastName: 'Person',
    address: '1 Example St',
    phone: '5550100',
    email: 'sample@example.test',
    jobType: 'Trim',
    jobValue: '125.50',
  },
  ...overrides,
});

async function archive(t, entries, links = [], crew) {
  const folder = mkdtempSync(join(tmpdir(), 'ecogrand-entries-test-'));
  t.after(() => {
    assert.equal(dirname(folder), tmpdir());
    rmSync(folder, { recursive: true, force: true });
  });
  const originals = join(folder, 'originals');
  mkdirSync(originals);
  const sourcePaths = [
    'entries',
    'employees',
    'communications',
    'address-usage',
  ].map((name) => {
    const file = name + '.db';
    const path = join(originals, file);
    const db = new Database(path);
    try {
      db.exec(
        'CREATE TABLE ecocut_schema_migrations (namespace text, version integer)',
      );
      db.prepare('INSERT INTO ecocut_schema_migrations VALUES (?, 1)').run(
        name,
      );
      if (name === 'entries') {
        db.exec('CREATE TABLE entries (id text PRIMARY KEY, payload text)');
        const insert = db.prepare('INSERT INTO entries VALUES (?, ?)');
        for (const entry of entries)
          insert.run(entry.id, JSON.stringify(entry));
      }
      if (name === 'employees') {
        db.exec(
          'CREATE TABLE employees_state (id text PRIMARY KEY, payload text)',
        );
        db.prepare("INSERT INTO employees_state VALUES ('default', ?)").run(
          JSON.stringify(
            crew ?? {
              history: links.map((jobEntryId) => ({ jobEntryId })),
              hours: [{ jobEntryId: null }],
            },
          ),
        );
      }
    } finally {
      db.close();
    }
    return { name, file, path };
  });
  return createBackup({
    destinationRoot: join(folder, 'backups'),
    sourcePaths,
  });
}

test('verified archive preserves lifecycle, snapshots and links without a database', async (t) => {
  const calendar = {
    start: date,
    end: '2026-01-02T15:00:00.000Z',
    eventId: 'test-event',
  };
  const execution = {
    status: 'completed',
    endedAt: calendar.end,
    updatedAt: calendar.end,
    totalHours: 0,
    crew: [],
  };
  const entries = [
    entry('declined', {
      salesStatus: 'not-proceeding',
      followUpNote: 'Test note',
    }),
    entry('reopened', {
      salesStatus: 'open',
      clientNameSnapshot: 'Historical label',
    }),
    entry('unscheduled', { variant: 'customer' }),
    entry('past', { variant: 'customer', calendar }),
    entry('finished', { variant: 'customer', calendar, execution }),
  ];
  const path = await archive(t, entries, ['reopened']);
  const snapshot = readEntriesSnapshot(path);
  assert.equal(snapshot.clients.length, 1);
  assert.equal(snapshot.opportunities.length, 5);
  assert.deepEqual(snapshot.jobs.map((job) => job.opportunity_id).sort(), [
    'finished',
    'past',
    'reopened',
    'unscheduled',
  ]);
  assert.deepEqual(
    snapshot.jobs.find((job) => job.opportunity_id === 'unscheduled'),
    { opportunity_id: 'unscheduled', calendar: null, execution: null },
  );
  assert.equal(
    snapshot.jobs.find((job) => job.opportunity_id === 'past').execution,
    null,
  );
  assert.deepEqual(
    snapshot.jobs.find((job) => job.opportunity_id === 'finished').execution,
    execution,
  );
  assert.equal(
    snapshot.opportunities.find((row) => row.id === 'declined').sales_status,
    'not-proceeding',
  );
  assert.deepEqual(
    snapshot.opportunities.find((row) => row.id === 'reopened').legacy_entry,
    entries[1],
  );
  const output = execFileSync(
    process.execPath,
    [
      join(__dirname, 'import-entries.cjs'),
      '--backup',
      path,
      '--company',
      cut.companyId,
      '--source',
      cut.sourceId,
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, ECOGRAND_ENTRIES_IMPORT_DATABASE_URL: '' },
    },
  );
  assert.deepEqual(JSON.parse(output), {
    status: 'preflight',
    snapshotSha256: snapshot.snapshotHash,
    clients: 1,
    opportunities: 5,
    jobs: 4,
  });
  appendFileSync(join(path, 'employees.db'), 'changed');
  assert.throws(() => readEntriesSnapshot(path), /verify or read/);
});

test('preflight rejects ambiguous grouping, dangling links and inconsistent lifecycle', async (t) => {
  const first = entry('a');
  const conflict = entry('b', {
    form: { ...first.form, firstName: 'Unrelated' },
  });
  const split = entry('b', {
    form: { ...first.form, email: 'changed@example.test' },
  });
  for (const [entries, links, expected] of [
    [[first, conflict], [], /Conflicting client details/],
    [[first, split], [], /Possible split client/],
    [[first], ['elsewhere'], /Unresolved crew job references/],
    [[entry('x', { acceptedAt: date })], [], /Invalid sales lifecycle/],
    [
      [entry('x', { calendar: { start: date, end: date } })],
      [],
      /Invalid job calendar/,
    ],
    [
      [entry('x', { execution: { status: 'running' } })],
      [],
      /Invalid job execution/,
    ],
  ]) {
    const path = await archive(t, entries, links);
    assert.throws(() => readEntriesSnapshot(path), expected);
  }
});

function crewFixture() {
  const base = {
    employeeId: 'employee',
    jobEntryId: 'same-id',
    assignmentId: 'assignment',
  };
  return {
    roster: [
      {
        id: 'employee',
        fullName: 'Test Employee',
        hourlyRate: 31.25,
        status: 'inactive',
      },
    ],
    history: [
      {
        ...base,
        id: 'history',
        scheduledStart: date,
        scheduledEnd: '2026-01-02T15:00:00Z',
        status: 'completed',
        hoursWorked: 1.25,
        linkedHoursEntryId: 'linked-hours',
        clientNameSnapshot: 'Past name',
      },
    ],
    hours: [
      {
        ...base,
        id: 'linked-hours',
        historyEntryId: 'history',
        workDate: '2026-01-02',
        updatedAt: date,
        hours: 1.25,
        source: 'assignment',
      },
      {
        id: 'manual-hours',
        employeeId: 'employee',
        workDate: '2026-01-01',
        updatedAt: date,
        hours: 0.75,
      },
    ],
  };
}

test('crew preflight preserves manual and linked hours and refuses broken links', async (t) => {
  const fixture = crewFixture();
  const path = await archive(t, [entry('same-id')], [], fixture);
  const crew = readCrewSnapshot(path);
  assert.deepEqual(crew.assignments, [{ id: 'assignment', job_id: 'same-id' }]);
  assert.deepEqual(crew.history[0].legacy_record, fixture.history[0]);
  assert.equal(crew.hours[1].source, 'manual');
  assert.equal(crew.hours[1].job_id, null);
  assert.equal(crew.roster[0].hourly_rate, 31.25);
  const output = execFileSync(
    process.execPath,
    [
      join(__dirname, 'import-entries.cjs'),
      '--backup',
      path,
      '--company',
      cut.companyId,
      '--source',
      cut.sourceId,
      '--crew',
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, ECOGRAND_ENTRIES_IMPORT_DATABASE_URL: '' },
    },
  );
  assert.deepEqual(JSON.parse(output), {
    status: 'preflight',
    roster: 1,
    assignments: 1,
    history: 1,
    hours: 2,
    snapshotSha256: crew.snapshotHash,
  });
  fixture.history[0].linkedHoursEntryId = 'missing';
  assert.throws(() => readCrewSnapshot(path + '-missing'), /verify or read/);
  const broken = await archive(t, [entry('same-id')], [], fixture);
  assert.throws(
    () => readCrewSnapshot(broken),
    /Invalid history and hours link/,
  );
});

const testDatabaseUrl = process.env.ECOGRAND_PG_DISPOSABLE_TEST_URL;
test(
  'PostgreSQL isolates companies, reconciles retries and rolls back all rows',
  { skip: !testDatabaseUrl },
  async (t) => {
    const url = new URL(testDatabaseUrl);
    assert.match(url.pathname, /^\/ecogrand_test_[a-z0-9_]+$/);
    const control = new Client({ connectionString: testDatabaseUrl });
    const suffix = randomBytes(6).toString('hex');
    const database = 'ecogrand_test_entries_' + suffix;
    const login = 'fixture_entries_' + suffix;
    const password = randomBytes(24).toString('hex');
    const clients = [];
    const connect = async (connectionString) => {
      const client = new Client({ connectionString });
      await client.connect();
      clients.push(client);
      return client;
    };
    await control.connect();
    try {
      await control.query('CREATE DATABASE ' + database);
      url.pathname = '/' + database;
      const admin = await connect(url.href);
      for (const migration of [
        '001_company_access.sql',
        '003_entries.sql',
        '004_crew.sql',
      ]) {
        await admin.query(
          readFileSync(
            join(__dirname, '..', 'postgres', 'migrations', migration),
            'utf8',
          ),
        );
      }
      const path = await archive(
        t,
        [entry('same-id', { variant: 'customer' })],
        [],
        crewFixture(),
      );
      const snapshot = readEntriesSnapshot(path);
      const crew = readCrewSnapshot(path);
      const airSnapshot = readEntriesSnapshot(
        await archive(t, [
          entry('same-id', {
            variant: 'customer',
            followUpNote: 'Air fixture',
          }),
        ]),
      );
      await admin.query('SET ROLE ecogrand_access_admin');
      for (const { companyId, sourceId } of [cut, air]) {
        await admin.query(
          'INSERT INTO crm_access.companies (id, slug, name) VALUES ($1, $2, $2)',
          [companyId, sourceId],
        );
        await admin.query(
          'INSERT INTO crm_entries.sources VALUES ($1, $2, $3)',
          [
            companyId,
            sourceId,
            sourceId === cut.sourceId
              ? snapshot.snapshotHash
              : airSnapshot.snapshotHash,
          ],
        );
      }
      await admin.query('RESET ROLE');
      await admin.query(
        'CREATE ROLE ' + login + " LOGIN PASSWORD '" + password + "'",
      );
      await admin.query('GRANT ecogrand_entries_import TO ' + login);
      url.username = login;
      url.password = password;
      const writer = await connect(url.href);
      const retry = await connect(url.href);
      await assert.rejects(importEntries(admin, cut, snapshot), /restricted/);
      await assert.rejects(
        importEntries(writer, { ...air, sourceId: cut.sourceId }, snapshot),
        /binding/,
      );
      await assert.rejects(
        importCrew(writer, cut, crew),
        /Import entries.*first/,
      );
      const results = await Promise.all([
        importEntries(writer, cut, snapshot),
        importEntries(retry, cut, snapshot),
      ]);
      assert.deepEqual(results.map(({ status }) => status).sort(), [
        'imported',
        'unchanged',
      ]);
      await assert.rejects(
        importEntries(writer, cut, {
          ...snapshot,
          snapshotHash: 'a'.repeat(64),
        }),
        /snapshot changed/,
      );

      // The job foreign key must ignore a matching opportunity in another company.
      await assert.rejects(
        importEntries(writer, air, { ...airSnapshot, opportunities: [] }),
        { code: '23503' },
      );
      for (const table of ['clients', 'opportunities', 'jobs', 'imports']) {
        const result = await admin.query(
          'SELECT 1 FROM crm_entries.' + table + ' WHERE company_id = $1',
          [air.companyId],
        );
        assert.equal(result.rowCount, 0);
      }
      await assert.rejects(
        importEntries(writer, air, snapshot),
        /snapshot does not match/,
      );
      await importEntries(writer, air, airSnapshot);
      await assert.rejects(importCrew(writer, cut, { ...crew, hours: [] }), {
        code: '23503',
      });
      for (const table of [
        'roster',
        'assignments',
        'history',
        'hours',
        'imports',
      ]) {
        const rows = await admin.query('SELECT 1 FROM crm_crew.' + table);
        assert.equal(rows.rowCount, 0);
      }
      assert.equal((await importCrew(writer, cut, crew)).status, 'imported');
      assert.equal((await importCrew(retry, cut, crew)).status, 'unchanged');
      const total = await admin.query(
        'SELECT sum(hours)::text AS total FROM crm_crew.hours',
      );
      assert.equal(total.rows[0].total, '2.00');
      await writer.query('SET ROLE ecogrand_entries_import');
      await writer.query("SELECT set_config('crm.company_id', $1, false)", [
        air.companyId,
      ]);
      assert.deepEqual(
        (await writer.query('SELECT company_id FROM crm_entries.jobs')).rows,
        [{ company_id: air.companyId }],
      );
      assert.equal(
        (await writer.query('SELECT * FROM crm_crew.hours')).rowCount,
        0,
      );
      await assert.rejects(writer.query('DELETE FROM crm_entries.jobs'), {
        code: '42501',
      });
      await writer.query('RESET ROLE');

      await admin.query(
        'UPDATE crm_entries.jobs SET calendar = $1 WHERE company_id = $2',
        ['{"changed":true}', cut.companyId],
      );
      await assert.rejects(
        importEntries(writer, cut, snapshot),
        /Imported rows differ in jobs/,
      );
    } finally {
      try {
        await Promise.all(clients.map((client) => client.end()));
        await control.query('DROP DATABASE IF EXISTS ' + database);
        await control.query('DROP ROLE IF EXISTS ' + login);
      } finally {
        await control.end();
      }
    }
  },
);

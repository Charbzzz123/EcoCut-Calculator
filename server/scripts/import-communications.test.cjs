const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, mkdirSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { Client, Pool } = require('pg');
const { createBackup } = require('./sqlite-archive.cjs');
const { readCommunicationsSnapshot } = require('./communications-snapshot.cjs');
const { importCommunications } = require('./import-communications.cjs');
const {
  importAddressUsage,
  readAddressSnapshot,
} = require('./import-address-usage.cjs');
const { readEntriesSnapshot } = require('./entries-snapshot.cjs');
const { readCrewSnapshot } = require('./crew-snapshot.cjs');
const { importEntries, importCrew } = require('./import-entries.cjs');

const company = {
  companyId: '00000000-0000-4000-8000-000000000001',
  sourceId: 'test-cut',
};
const archiveDate = '2026-01-04T10:00:00.000Z';
const clientEmail = 'client@example.test';

function seedWorkflowStore(db, name) {
  db.exec(
    'CREATE TABLE ecocut_schema_migrations (namespace text, version integer)',
  );
  db.prepare('INSERT INTO ecocut_schema_migrations VALUES (?, 1)').run(name);
  if (name === 'entries') {
    db.exec('CREATE TABLE entries (id text PRIMARY KEY, payload text)');
    db.prepare("INSERT INTO entries VALUES ('job', ?)").run(
      JSON.stringify({
        id: 'job',
        variant: 'customer',
        createdAt: archiveDate,
        hedges: {},
        form: {
          firstName: 'Synthetic',
          lastName: 'Client',
          address: '1 Example St',
          phone: '',
          email: clientEmail,
          jobType: 'Trim',
          jobValue: '125.50',
        },
      }),
    );
  } else if (name === 'employees') {
    db.exec('CREATE TABLE employees_state (id text PRIMARY KEY, payload text)');
    db.prepare("INSERT INTO employees_state VALUES ('default', ?)").run(
      JSON.stringify({
        roster: [
          {
            id: 'worker',
            fullName: 'Test Worker',
            hourlyRate: 22.5,
            status: 'active',
          },
        ],
        history: [
          {
            id: 'history',
            employeeId: 'worker',
            jobEntryId: 'job',
            assignmentId: 'assignment',
            status: 'scheduled',
            hoursWorked: 0,
            linkedHoursEntryId: 'hours',
            siteLabel: 'Example site',
            address: '1 Example St',
            scheduledStart: archiveDate,
            scheduledEnd: '2026-01-04T11:00:00Z',
          },
        ],
        hours: [
          {
            id: 'hours',
            employeeId: 'worker',
            jobEntryId: 'job',
            assignmentId: 'assignment',
            historyEntryId: 'history',
            source: 'assignment',
            hours: 1.25,
            workDate: '2026-01-04',
            updatedAt: archiveDate,
          },
        ],
      }),
    );
  } else {
    db.exec(
      'CREATE TABLE address_usage (month_key text, metric text, count integer, updated_at text)',
    );
    db.prepare(
      "INSERT INTO address_usage VALUES ('2026-01', 'autocomplete_requests', 7, ?)",
    ).run(archiveDate);
  }
}

async function fixture(t, broken = false) {
  const root = mkdtempSync(join(tmpdir(), 'ecogrand-communications-'));
  t.after(() => {
    assert.equal(dirname(root), tmpdir());
    rmSync(root, { recursive: true, force: true });
  });
  const originals = join(root, 'originals');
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
      if (name !== 'communications') {
        seedWorkflowStore(db, name);
        return { name, file, path };
      }
      db.exec(`
        CREATE TABLE ecocut_schema_migrations (namespace text, version integer);
        INSERT INTO ecocut_schema_migrations VALUES ('communications-state', 1), ('communications-chats', 1);
        CREATE TABLE communications_state (id integer PRIMARY KEY, payload text, updated_at text);
        CREATE TABLE chat_conversations (conversation_id text PRIMARY KEY, payload text);
        CREATE TABLE chat_messages (message_id text PRIMARY KEY, conversation_id text, payload text);
        CREATE TABLE chat_client_links (client_id text PRIMARY KEY, quo_contact_id text);
        CREATE TABLE chat_sync_cursors (cursor_key text PRIMARY KEY, cursor_value text);
        CREATE TABLE chat_webhook_events (provider_event_id text PRIMARY KEY, payload text);
        CREATE TABLE chat_conversation_reads (conversation_id text PRIMARY KEY, last_read_at text);
        CREATE TABLE chat_quo_contacts (contact_id text PRIMARY KEY, payload text);
        CREATE TABLE chat_quo_contact_phones (phone text PRIMARY KEY, contact_id text);
        CREATE TABLE chat_quo_api_monthly_usage (month text PRIMARY KEY, requests integer, successes integer, failures integer, rate_limited integer);
        INSERT INTO chat_conversations VALUES ('thread', '{}');
        INSERT INTO chat_messages VALUES ('message', 'thread', '{"message":"Synthetic"}');
        INSERT INTO chat_quo_contacts VALUES ('contact', '{}');
        INSERT INTO chat_sync_cursors VALUES ('messages', 'cursor-position');
        INSERT INTO chat_webhook_events VALUES ('event-one', '{}');
        INSERT INTO chat_conversation_reads VALUES ('thread', '2026-01-03T10:00:00Z');
        INSERT INTO chat_quo_contact_phones VALUES ('+15550101000', 'contact');
        INSERT INTO chat_quo_api_monthly_usage VALUES ('2026-01', 3, 2, 1, 0);
      `);
      db.prepare("INSERT INTO chat_client_links VALUES (?, 'contact')").run(
        clientEmail,
      );
      if (broken)
        db.exec("UPDATE chat_messages SET conversation_id = 'missing'");
      const pending = {
        channel: 'both',
        recipients: [{ clientId: clientEmail }],
      };
      db.prepare('INSERT INTO communications_state VALUES (1, ?, ?)').run(
        JSON.stringify({
          campaigns: [
            { campaignId: 'campaign', channel: 'both', status: 'scheduled' },
          ],
          pendingDispatches: [{ campaignId: 'campaign', payload: pending }],
          campaignAudit: [{ campaignId: 'campaign', action: 'scheduled' }],
          campaignEvents: [{ campaignId: 'campaign', eventType: 'queued' }],
          suppressions: [
            {
              channel: 'email',
              value: 'suppress@example.test',
              reason: 'unsubscribe',
            },
          ],
        }),
        archiveDate,
      );
      return { name, file, path };
    } finally {
      db.close();
    }
  });
  return createBackup({ destinationRoot: join(root, 'backups'), sourcePaths });
}

test('preflight preserves chat references, consent and a separate held dispatch', async (t) => {
  const snapshot = readCommunicationsSnapshot(await fixture(t));
  assert.deepEqual(snapshot.providers, ['hostinger', 'quo']);
  assert.equal(snapshot.records.length, 13);
  const row = (kind) => snapshot.records.find((record) => record.kind === kind);
  assert.equal(row('client_link').client_key, clientEmail);
  assert.equal(row('cursor').payload.cursor_value, 'cursor-position');
  assert.equal(row('webhook_event').legacy_key, 'event-one');
  assert.equal(row('suppression').payload.record.reason, 'unsubscribe');
  assert.equal(snapshot.held[0].campaign_id, 'campaign');
  const broken = await fixture(t, true);
  assert.throws(() => readCommunicationsSnapshot(broken), /Unresolved message/);
});

const url = process.env.ECOGRAND_PG_DISPOSABLE_TEST_URL;
test(
  'PostgreSQL reconciles all four stores from one backup and holds broadcasts',
  { skip: !url },
  async (t) => {
    const databaseUrl = new URL(url);
    assert.match(databaseUrl.pathname, /^\/ecogrand_test_[a-z0-9_]+$/);
    const archive = await fixture(t);
    const snapshot = readCommunicationsSnapshot(archive);
    const entries = readEntriesSnapshot(archive);
    const crew = readCrewSnapshot(archive);
    const address = readAddressSnapshot(archive);
    const mapping = { ...company, accountKey: 'google-test' };
    const control = new Client({ connectionString: url });
    const suffix = randomBytes(6).toString('hex');
    const name = 'ecogrand_test_comms_' + suffix;
    const login = 'fixture_comms_' + suffix;
    const runtimeLogin = 'fixture_job_' + suffix;
    const password = randomBytes(24).toString('hex');
    let admin;
    let writer;
    await control.connect();
    try {
      await control.query('CREATE DATABASE ' + name);
      databaseUrl.pathname = '/' + name;
      admin = new Client({ connectionString: databaseUrl.href });
      await admin.connect();
      for (const file of [
        '001_company_access.sql',
        '002_address_usage.sql',
        '003_entries.sql',
        '004_crew.sql',
        '005_communications.sql',
        '007_job_run_transactions.sql',
      ]) {
        await admin.query(
          readFileSync(
            join(__dirname, '..', 'postgres', 'migrations', file),
            'utf8',
          ),
        );
      }
      await admin.query('SET ROLE ecogrand_access_admin');
      await admin.query(
        "INSERT INTO crm_access.companies VALUES ($1, $2, 'Test Company')",
        [company.companyId, company.sourceId],
      );
      await admin.query('INSERT INTO crm_entries.sources VALUES ($1, $2, $3)', [
        company.companyId,
        company.sourceId,
        snapshot.entriesHash,
      ]);
      await admin.query(
        "INSERT INTO crm_communications.sources VALUES ($1, 'quo-test', 'hostinger-test', $2)",
        [company.companyId, snapshot.snapshotHash],
      );
      await admin.query(
        "INSERT INTO crm_usage.address_accounts (company_id, provider, account_key, legacy_source_id) VALUES ($1, 'google', $2, $3)",
        [mapping.companyId, mapping.accountKey, mapping.sourceId],
      );
      await admin.query('RESET ROLE');
      await admin.query(
        'CREATE ROLE ' + login + " LOGIN PASSWORD '" + password + "'",
      );
      await admin.query(
        'GRANT ecogrand_entries_import, ecogrand_usage_import TO ' + login,
      );
      databaseUrl.username = login;
      databaseUrl.password = password;
      writer = new Client({ connectionString: databaseUrl.href });
      await writer.connect();
      await assert.rejects(
        importCommunications(writer, company, snapshot),
        /approved snapshot/,
      );
      const loadAddress = () => importAddressUsage(writer, mapping, address);
      const loadEntries = () => importEntries(writer, company, entries);
      const loadCrew = () => importCrew(writer, company, crew);
      await assert.rejects(
        loadCrew,
        /Import entries from the same approved backup first/,
      );
      for (const load of [loadAddress, loadEntries, loadCrew]) {
        assert.equal((await load()).status, 'imported');
      }
      const invalidLink = {
        ...snapshot,
        records: snapshot.records.map((record) =>
          record.client_key
            ? { ...record, client_key: 'missing@example.test' }
            : record,
        ),
      };
      await assert.rejects(importCommunications(writer, company, invalidLink), {
        code: '23503',
      });
      assert.equal(
        (await admin.query('SELECT * FROM crm_communications.records'))
          .rowCount,
        0,
      );
      assert.equal(
        (await admin.query('SELECT * FROM crm_communications.held_dispatches'))
          .rowCount,
        0,
      );
      assert.equal(
        (await importCommunications(writer, company, snapshot)).status,
        'imported',
      );
      assert.equal(
        (await importCommunications(writer, company, snapshot)).status,
        'unchanged',
      );
      const held = await admin.query(
        'SELECT campaign_id, payload FROM crm_communications.held_dispatches',
      );
      assert.deepEqual(held.rows, snapshot.held);
      for (const load of [loadAddress, loadEntries, loadCrew]) {
        assert.equal((await load()).status, 'unchanged');
      }
      const linked = await admin.query(
        `SELECT h.hours::float8 AS hours, a.count::int AS requests, c.legacy_key
         FROM crm_crew.hours h
         JOIN crm_entries.jobs j ON (j.company_id, j.opportunity_id) = (h.company_id, h.job_id)
         JOIN crm_entries.opportunities o ON (o.company_id, o.id) = (j.company_id, j.opportunity_id)
         JOIN crm_entries.clients c ON (c.company_id, c.id) = (o.company_id, o.client_id)
         JOIN crm_communications.records r ON (r.company_id, r.client_key) = (c.company_id, c.legacy_key)
         JOIN crm_usage.address_monthly a ON a.company_id = c.company_id
         WHERE r.kind = 'client_link'`,
      );
      assert.deepEqual(linked.rows, [
        { hours: 1.25, requests: 7, legacy_key: clientEmail },
      ]);
      await t.test(
        'job start and finish commit together with crew changes',
        async () => {
          require('reflect-metadata');
          require('ts-node').register({
            project: join(__dirname, '..', 'tsconfig.json'),
            transpileOnly: true,
          });
          const {
            applyPostgresJobRun,
          } = require('../src/employees/postgres-job-runs.ts');
          const scope = {
            companyId: company.companyId,
            issuer: 'urn:synthetic',
            subject: 'job-owner',
          };
          const ownerId = '00000000-0000-4000-8000-000000000003';
          await admin.query('INSERT INTO crm_access.users (id) VALUES ($1)', [
            ownerId,
          ]);
          await admin.query(
            'INSERT INTO crm_access.identities VALUES ($1, $2, $3)',
            [scope.issuer, scope.subject, ownerId],
          );
          await admin.query(
            "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'owner')",
            [scope.companyId, ownerId],
          );
          await admin.query(
            'CREATE ROLE ' +
              runtimeLogin +
              " LOGIN PASSWORD '" +
              password +
              "'",
          );
          await admin.query('GRANT ecogrand_runtime TO ' + runtimeLogin);
          databaseUrl.username = runtimeLogin;
          const pool = new Pool({ connectionString: databaseUrl.href });
          const start = { type: 'start', historyId: 'history' };
          const finish = {
            type: 'finish',
            historyId: 'history',
            completionNote: 'Finished',
          };
          const readRun = async () =>
            (
              await admin.query(`
          SELECT j.execution, h.status, h.legacy_record AS history, w.legacy_record AS hours
          FROM crm_entries.jobs j
          JOIN crm_crew.history h ON (h.company_id, h.job_id) = (j.company_id, j.opportunity_id)
          JOIN crm_crew.hours w ON (w.company_id, w.history_id) = (h.company_id, h.id)
        `)
            ).rows[0];
          try {
            await assert.rejects(
              applyPostgresJobRun(
                pool,
                { ...scope, subject: 'unknown' },
                start,
              ),
              { status: 403 },
            );
            const starts = await Promise.allSettled([
              applyPostgresJobRun(pool, scope, start),
              applyPostgresJobRun(pool, scope, start),
            ]);
            assert.deepEqual(starts.map((result) => result.status).sort(), [
              'fulfilled',
              'rejected',
            ]);
            assert.equal(
              starts.find((result) => result.status === 'rejected').reason
                .status,
              409,
            );
            const running = await readRun();
            assert.equal(running.execution.status, 'running');
            assert.equal(running.history.runStartedAt, running.hours.clockInAt);
            assert.equal(running.execution.startedAt, running.hours.clockInAt);

            await admin.query(`
            CREATE FUNCTION crm_crew.reject_test_hours() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'test hours failure'; END;
            $$;
            CREATE TRIGGER reject_test_hours BEFORE UPDATE ON crm_crew.hours
            FOR EACH ROW EXECUTE FUNCTION crm_crew.reject_test_hours();
          `);
            await assert.rejects(
              applyPostgresJobRun(pool, scope, finish),
              /test hours failure/,
            );
            assert.deepEqual(await readRun(), running);
            await admin.query(
              'DROP TRIGGER reject_test_hours ON crm_crew.hours',
            );

            await applyPostgresJobRun(pool, scope, finish);
            const completed = await readRun();
            assert.equal(completed.execution.status, 'completed');
            assert.equal(completed.status, 'completed');
            assert.equal(
              completed.hours.clockOutAt,
              completed.execution.endedAt,
            );
            assert.equal(completed.hours.hours, completed.execution.totalHours);
            assert.equal(completed.execution.completionNote, 'Finished');
            await assert.rejects(applyPostgresJobRun(pool, scope, finish), {
              status: 409,
            });
            assert.deepEqual(await readRun(), completed);
            assert.equal(
              (await pool.query('SELECT * FROM crm_entries.jobs')).rowCount,
              0,
            );
          } finally {
            await pool.end();
          }
        },
      );
      assert.equal(
        (await writer.query('SELECT * FROM crm_communications.records'))
          .rowCount,
        0,
      );
      await admin.query(
        "UPDATE crm_communications.held_dispatches SET payload = '{}'::jsonb",
      );
      await assert.rejects(
        importCommunications(writer, company, snapshot),
        /rows differ in held_dispatches/,
      );
    } finally {
      try {
        if (writer) await writer.end();
        if (admin) await admin.end();
        await control.query('DROP DATABASE IF EXISTS ' + name);
        await control.query('DROP ROLE IF EXISTS ' + login);
        await control.query('DROP ROLE IF EXISTS ' + runtimeLogin);
      } finally {
        await control.end();
      }
    }
  },
);

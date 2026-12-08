const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, mkdirSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { Client } = require('pg');
const { createBackup } = require('./sqlite-archive.cjs');
const { readCommunicationsSnapshot } = require('./communications-snapshot.cjs');
const { importCommunications } = require('./import-communications.cjs');

const company = {
  companyId: '00000000-0000-4000-8000-000000000001',
  sourceId: 'test-cut',
};
const archiveDate = '2026-01-04T10:00:00.000Z';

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
      if (name !== 'communications') return { name, file, path };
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
        INSERT INTO chat_client_links VALUES ('legacy-client', 'contact');
        INSERT INTO chat_sync_cursors VALUES ('messages', 'cursor-position');
        INSERT INTO chat_webhook_events VALUES ('event-one', '{}');
        INSERT INTO chat_conversation_reads VALUES ('thread', '2026-01-03T10:00:00Z');
        INSERT INTO chat_quo_contact_phones VALUES ('+15550101000', 'contact');
        INSERT INTO chat_quo_api_monthly_usage VALUES ('2026-01', 3, 2, 1, 0);
      `);
      if (broken)
        db.exec("UPDATE chat_messages SET conversation_id = 'missing'");
      const pending = {
        channel: 'both',
        recipients: [{ clientId: 'legacy-client' }],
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
  assert.equal(row('client_link').client_key, 'legacy-client');
  assert.equal(row('cursor').payload.cursor_value, 'cursor-position');
  assert.equal(row('webhook_event').legacy_key, 'event-one');
  assert.equal(row('suppression').payload.record.reason, 'unsubscribe');
  assert.equal(snapshot.held[0].campaign_id, 'campaign');
  const broken = await fixture(t, true);
  assert.throws(() => readCommunicationsSnapshot(broken), /Unresolved message/);
});

const url = process.env.ECOGRAND_PG_DISPOSABLE_TEST_URL;
test(
  'PostgreSQL preserves a held dispatch and rolls back a bad CRM link',
  { skip: !url },
  async (t) => {
    const databaseUrl = new URL(url);
    assert.match(databaseUrl.pathname, /^\/ecogrand_test_[a-z0-9_]+$/);
    const snapshot = readCommunicationsSnapshot(await fixture(t));
    const control = new Client({ connectionString: url });
    const suffix = randomBytes(6).toString('hex');
    const name = 'ecogrand_test_comms_' + suffix;
    const login = 'fixture_comms_' + suffix;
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
        '003_entries.sql',
        '005_communications.sql',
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
      await admin.query('RESET ROLE');
      await admin.query(
        'CREATE ROLE ' + login + " LOGIN PASSWORD '" + password + "'",
      );
      await admin.query('GRANT ecogrand_entries_import TO ' + login);
      databaseUrl.username = login;
      databaseUrl.password = password;
      writer = new Client({ connectionString: databaseUrl.href });
      await writer.connect();
      await assert.rejects(
        importCommunications(writer, company, snapshot),
        /approved snapshot/,
      );
      await admin.query(
        'INSERT INTO crm_entries.imports (company_id, snapshot_sha256) VALUES ($1, $2)',
        [company.companyId, snapshot.entriesHash],
      );
      await assert.rejects(importCommunications(writer, company, snapshot), {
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
      await admin.query(
        "INSERT INTO crm_entries.clients VALUES ($1, $2, 'legacy-client', '{}')",
        [company.companyId, 'b'.repeat(64)],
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
      } finally {
        await control.end();
      }
    }
  },
);

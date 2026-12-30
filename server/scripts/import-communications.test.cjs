const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const {
  appendFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
} = require('node:fs');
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
const {
  compareReconciliation,
} = require('./verify-postgres-reconciliation.cjs');
const {
  acceptedQuoteTotals,
  buildReconciliationBaseline,
  sumHours,
  summarizeBookings,
} = require('./build-postgres-reconciliation-baseline.cjs');
const { importEntries, importCrew } = require('./import-entries.cjs');
const {
  verifyOpportunityCreation,
} = require('./verify-opportunity-creation.cjs');

const company = {
  companyId: '00000000-0000-4000-8000-000000000001',
  sourceId: 'test-cut',
};
const clientEmail = 'client@example.test';
const addressAccountKey = 'google-test';
const counterFingerprint = (lines) =>
  createHash('sha256').update(lines).digest('hex');
const emptyFingerprint = createHash('sha256').digest('hex');
const importedAssignmentFingerprint = createHash('sha256')
  .update(
    ['assignment', 'job']
      .map((value) => Buffer.from(value).toString('hex'))
      .join(':'),
  )
  .digest('hex');
const importedBroadcastHistoryFingerprint = createHash('sha256')
  .update(
    [
      ['campaign', 'campaign', 'campaign', 'scheduled', 'both'],
      ['campaign_audit', '1', 'campaign', 'scheduled', null],
      ['campaign_event', '1', 'campaign', 'queued', null],
    ]
      .map((row) =>
        row
          .map((value) =>
            value === null ? '-' : Buffer.from(value).toString('hex'),
          )
          .join(':'),
      )
      .join('\n'),
  )
  .digest('hex');
const importedQuoContactIndexFingerprint = createHash('sha256')
  .update(
    [
      ['contact', 'contact', 'active'],
      ['phone_lookup', '+15550101000', 'contact'],
    ]
      .map((row) =>
        row.map((value) => Buffer.from(value).toString('hex')).join(':'),
      )
      .join('\n'),
  )
  .digest('hex');
const importedChatSyncFingerprint = createHash('sha256')
  .update(
    [
      ['cursor', 'messages', 'cursor-position'],
      ['webhook_event', 'event-one', null],
    ]
      .map((row) =>
        row
          .map((value) =>
            value === null ? '-' : Buffer.from(value).toString('hex'),
          )
          .join(':'),
      )
      .join('\n'),
  )
  .digest('hex');
const importedReadMarkerFingerprint = createHash('sha256')
  .update(
    ['thread', 'thread', '2026-01-03T10:00:00Z']
      .map((value) => Buffer.from(value).toString('hex'))
      .join(':'),
  )
  .digest('hex');
const importedChatRoutingFingerprint = createHash('sha256')
  .update(
    [
      ['conversation', 'thread', 'contact'],
      ['message', 'message', 'thread'],
    ]
      .map((row) =>
        row.map((field) => Buffer.from(field).toString('hex')).join(':'),
      )
      .join('\n'),
  )
  .digest('hex');
const importedQuoUsageFingerprint = createHash('sha256')
  .update(
    ['2026-01', '2026-01', '3', '2', '1', '0']
      .map((value) => Buffer.from(value).toString('hex'))
      .join(':'),
  )
  .digest('hex');
const heldFingerprint = (id) =>
  createHash('sha256').update(Buffer.from(id).toString('hex')).digest('hex');
const suppressionValue = 'suppress@example.test';
const importedSuppressionFingerprint = createHash('sha256')
  .update(
    [JSON.stringify(['email', suppressionValue]), 'email', suppressionValue]
      .map((value) => Buffer.from(value).toString('hex'))
      .join(':'),
  )
  .digest('hex');
const importedClientDirectoryFingerprint = createHash('sha256')
  .update(
    [
      createHash('sha256').update(clientEmail).digest('hex'),
      clientEmail,
      clientEmail,
      'Synthetic',
      'Client',
      '1 Example St',
      '',
      clientEmail,
    ]
      .map((value) => Buffer.from(value).toString('hex'))
      .join(':'),
  )
  .digest('hex');
const importedRosterFingerprint = createHash('sha256')
  .update(
    ['worker', 'Test Worker', 'active', '22.5']
      .map((value) => Buffer.from(value).toString('hex'))
      .join(':'),
  )
  .digest('hex');
const importedHistoryFingerprint = createHash('sha256')
  .update(
    [
      'history',
      'worker',
      'job',
      'assignment',
      null,
      'hours',
      'scheduled',
      '0',
      '2026-01-04T10:00:00.000Z',
      '2026-01-04T11:00:00Z',
      null,
      null,
    ]
      .map((value) =>
        value === null ? '-' : Buffer.from(value).toString('hex'),
      )
      .join(':'),
  )
  .digest('hex');
const importedHoursFingerprint = createHash('sha256')
  .update(
    [
      'hours',
      'worker',
      'job',
      'assignment',
      'history',
      '2026-01-04',
      'assignment',
      '1.25',
    ]
      .map((value) => Buffer.from(value).toString('hex'))
      .join(':'),
  )
  .digest('hex');
const importedLinkFingerprint = createHash('sha256')
  .update(
    [clientEmail, clientEmail, 'contact']
      .map((value) => Buffer.from(value).toString('hex'))
      .join(':'),
  )
  .digest('hex');
const originalCounterFingerprint = counterFingerprint(
  'google-test:2026-01:autocomplete_requests:7',
);
const archiveDate = '2026-01-04T10:00:00.000Z';
const opportunityDate = String(Date.parse(archiveDate) * 1000);
const importedOpportunityFingerprint = createHash('sha256')
  .update(
    [
      'job',
      createHash('sha256').update(clientEmail).digest('hex'),
      'accepted',
      opportunityDate,
      opportunityDate,
      null,
      '125.50',
    ]
      .map((value) =>
        value === null ? '-' : Buffer.from(value).toString('hex'),
      )
      .join(':'),
  )
  .digest('hex');

function seedWorkflowStore(db, name, booking, execution) {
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
        ...(booking && { calendar: booking }),
        ...(execution && { execution }),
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

async function fixture(t, broken = false, booking, execution) {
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
        seedWorkflowStore(db, name, booking, execution);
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
        INSERT INTO chat_conversations VALUES ('thread', '{"id":"thread","contactId":"contact","displayName":"Synthetic Contact","lastMessageAt":"2026-01-04T12:00:00.000Z"}');
        INSERT INTO chat_messages VALUES ('message', 'thread', '{"id":"message","conversationId":"thread","direction":"incoming","from":"+15550101000","content":"Synthetic chat","createdAt":"2026-01-04T12:00:00.000Z"}');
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

test('builds a reconciliation baseline only from verified backup data', async (t) => {
  const archive = await fixture(t);
  const output = join(dirname(archive), 'expected.json');
  const script = join(__dirname, 'build-postgres-reconciliation-baseline.cjs');
  const args = [
    script,
    '--backup',
    archive,
    '--company',
    company.companyId,
    '--account',
    addressAccountKey,
    '--output',
    output,
  ];
  const run = (options) =>
    spawnSync(process.execPath, options, { encoding: 'utf8' });

  const unconfirmed = run(args);
  assert.equal(unconfirmed.status, 1);
  assert.match(unconfirmed.stderr, /one-dedicated-address-account/);
  assert.equal(existsSync(output), false);
  const supported = [...args, '--one-dedicated-address-account'];
  const success = run(supported);
  assert.equal(success.status, 0, success.stderr);
  const saved = readFileSync(output, 'utf8');
  const parsed = JSON.parse(saved);
  assert.deepEqual(
    parsed,
    buildReconciliationBaseline(archive, company.companyId, addressAccountKey),
  );
  assert.deepEqual(parsed.addresses, {
    accounts: 1,
    counterRows: 1,
    counterFingerprint: originalCounterFingerprint,
    importedAccounts: 1,
    importedCounterRows: 1,
  });
  assert.equal(parsed.crew.totalHours, '1.25');
  assert.doesNotMatch(saved, /Example St|Synthetic/);
  assert.equal(parsed.communications.heldDispatches, 1);
  assert.doesNotMatch(saved, /example\.test|clientEmail|recipients|checksum/);
  assert.equal(run(supported).status, 1);
  assert.equal(readFileSync(output, 'utf8'), saved);

  assert.throws(
    () =>
      buildReconciliationBaseline(archive, company.companyId, 'google-test\n'),
    /approved Google address account key/,
  );
  appendFileSync(join(archive, 'address-usage.db'), 'tampered fixture');
  assert.throws(
    () =>
      buildReconciliationBaseline(
        archive,
        company.companyId,
        addressAccountKey,
      ),
    /verify the SQLite backup/,
  );
  assert.throws(
    () => buildReconciliationBaseline(archive, 'invalid', addressAccountKey),
    /approved company UUID/,
  );
});

test('sums imported hours using the exact written decimal values', () => {
  const total = (...values) => sumHours(values.map((hours) => ({ hours })));
  assert.equal(total(), '0');
  assert.equal(total(0.1, 0.2, 1e-7), '0.3000001');
  assert.equal(total(1e21, 0.1, 1e-7), '1000000000000000000000.1000001');
});

test('sums only exact accepted quote cents and counts ambiguous values', () => {
  const values = [
    ...[' $1.2 ', '0.03', '999999999999999999.99', '0'].map((value) => [
      'accepted',
      value,
    ]),
    ...['1,200.00', '3.001', '-1', '5e3', '12\n', '', 5].map((value) => [
      'accepted',
      value,
    ]),
    ['open', '250'],
    ['not-proceeding', '250'],
  ];
  assert.deepEqual(
    acceptedQuoteTotals(
      values.map(([status, value]) => ({
        sales_status: status,
        legacy_entry: { form: { jobValue: value } },
      })),
    ),
    {
      acceptedQuoteCents: '100000000000000000122',
      acceptedQuotesNeedingReview: 7,
    },
  );
});

test('booking fingerprints are stable across row order and protect optional fields', () => {
  const base = { start: archiveDate, end: '2026-01-04T11:00:00.000Z' };
  const booked = [
    { opportunity_id: 'job:a😀', calendar: { ...base, eventId: 'event:é' } },
    { opportunity_id: 'job', calendar: base },
  ];
  const expected = summarizeBookings(booked);
  assert.equal(expected.bookedJobs, 2);
  assert.deepEqual(summarizeBookings([...booked].reverse()), expected);
  assert.deepEqual(
    summarizeBookings([
      ...booked,
      { opportunity_id: 'omitted', calendar: null },
    ]),
    expected,
  );
  const emptyEvent = { ...booked[1], calendar: { ...base, eventId: '' } };
  assert.notEqual(
    summarizeBookings([booked[0], emptyEvent]).bookingFingerprint,
    expected.bookingFingerprint,
  );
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
    const mapping = { ...company, accountKey: addressAccountKey };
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
        '006_address_reservations.sql',
        '007_job_run_transactions.sql',
        '008_cancel_crew_schedule.sql',
        '009_reassign_crew_schedule.sql',
        '010_create_crew_assignment.sql',
        '011_manage_crew_roster.sql',
        '012_maintain_manual_hours.sql',
        '013_client_directory_reads.sql',
        '014_create_opportunities.sql',
        '015_accept_opportunities.sql',
        '016_opportunity_sales_outcomes.sql',
        '017_cancel_local_job_bookings.sql',
        '018_confirm_google_booking_cancellation.sql',
        '019_execute_google_booking_cancellation.sql',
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
      // Rehearse the upgrade with a request recorded before work edits existed.
      const {
        rows: [beforeUpgrade],
      } = await admin.query(
        `UPDATE crm_entries.opportunities
         SET creation_request_id = gen_random_uuid(), creation_request_sha256 = repeat('a', 64)
         WHERE company_id = $1 AND id = 'job' RETURNING legacy_entry`,
        [company.companyId],
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '020_edit_opportunity_work_details.sql',
          ),
          'utf8',
        ),
      );
      const {
        rows: [afterUpgrade],
      } = await admin.query(
        "SELECT creation_response FROM crm_entries.opportunities WHERE company_id = $1 AND id = 'job'",
        [company.companyId],
      );
      assert.deepEqual(
        afterUpgrade.creation_response,
        beforeUpgrade.legacy_entry,
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '021_edit_client_contact.sql',
          ),
          'utf8',
        ),
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '022_record_local_job_bookings.sql',
          ),
          'utf8',
        ),
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '023_reschedule_local_job_bookings.sql',
          ),
          'utf8',
        ),
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '024_read_company_communications.sql',
          ),
          'utf8',
        ),
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '025_chat_read_markers.sql',
          ),
          'utf8',
        ),
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '026_chat_client_links.sql',
          ),
          'utf8',
        ),
      );
      const preRevisionLink = await admin.query(
        `INSERT INTO crm_communications.chat_client_links (company_id, contact_id, client_id)
         SELECT company_id, 'revision-migration-fixture', id FROM crm_entries.clients
         WHERE company_id = $1 ORDER BY id LIMIT 1 RETURNING client_id`,
        [company.companyId],
      );
      assert.equal(preRevisionLink.rowCount, 1);
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '027_chat_link_revisions.sql',
          ),
          'utf8',
        ),
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '028_runtime_suppressions.sql',
          ),
          'utf8',
        ),
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '029_read_held_dispatch_inventory.sql',
          ),
          'utf8',
        ),
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '030_read_import_evidence.sql',
          ),
          'utf8',
        ),
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '031_read_crew_assignment_reconciliation.sql',
          ),
          'utf8',
        ),
      );
      await admin.query(
        readFileSync(
          join(
            __dirname,
            '..',
            'postgres',
            'migrations',
            '032_shared_address_quotas.sql',
          ),
          'utf8',
        ),
      );
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '033_scoped_chat_rehearsal.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '034_company_hub.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '035_finance_contracts.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '036_inventory_register.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '037_supplier_bills.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '038_cash_accounts.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '039_equipment_lifecycle.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '040_stock_movements.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '041_opportunity_follow_ups.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '042_customer_relationships.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '043_customer_retention.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '044_callback_rounds.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '045_callback_work.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '046_reminder_series.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '047_retention_dashboard.sql'), 'utf8'));
      await admin.query(readFileSync(join(__dirname, '..', 'postgres', 'migrations', '048_booking_history.sql'), 'utf8'));
      const revised = await admin.query(
        `DELETE FROM crm_communications.chat_client_links
         WHERE company_id = $1 AND contact_id = 'revision-migration-fixture'
         RETURNING client_id, revision`,
        [company.companyId],
      );
      assert.equal(
        revised.rows[0].client_id,
        preRevisionLink.rows[0].client_id,
      );
      assert.match(revised.rows[0].revision, /^[a-f0-9-]{36}$/);
      await t.test(
        'entry reads and crew changes enforce company access on PostgreSQL',
        async (workflow) => {
          require('reflect-metadata');
          require('ts-node').register({
            project: join(__dirname, '..', 'tsconfig.json'),
            transpileOnly: true,
            experimentalResolver: true,
          });
          const {
            Module,
            ServiceUnavailableException,
          } = require('@nestjs/common');
          const { Test } = require('@nestjs/testing');
          const {
            CompanyCalendarService,
          } = require('../src/calendar/company-calendar.service');
          const calendarRequests = [];
          const calendarVerifications = [];
          const calendarFixture = {
            revision: { calendarId: 'fixture-calendar', etag: 'v1' },
            error: null,
            beforeReply: null,
            deleteEnabled: false,
            deleteError: null,
            deletions: [],
          };
          const request = require('supertest');
          const { generateKeyPair, SignJWT } = await import('jose');
          const { publicKey, privateKey } = await generateKeyPair('RS256');
          const {
            EmployeesModule,
          } = require('../src/employees/employees.module.ts');
          const {
            EmployeesRepository,
          } = require('../src/employees/employees.repository.ts');
          const { EntriesModule } = require('../src/entries/entries.module.ts');
          const {
            PostgresEntriesModule,
          } = require('../src/entries/postgres-entries.module.ts');
          const {
            PostgresReconciliationModule,
          } = require('../src/storage/postgres-reconciliation.module.ts');
          const {
            PostgresAddressUsageModule,
          } = require('../src/addresses/postgres-address-usage.module.ts');
          const {
            PostgresCommunicationsModule,
          } = require('../src/communications/postgres-communications.module.ts');
          const {
            EntriesService,
          } = require('../src/entries/entries.service.ts');
          const {
            EntraTokenVerifier,
            extractBearerToken,
            verifyAccessToken,
          } = require('../src/auth/entra-token-verifier.ts');
          const {
            SYNTHETIC_POSTGRES_POOL,
          } = require('../src/postgres/synthetic-postgres.module.ts');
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
          const otherCompanyId = '00000000-0000-4000-8000-000000000004';
          const audience = 'crm-job-test-api';
          const issueToken = (subject, tokenAudience = audience) =>
            new SignJWT({ scp: 'access_as_user' })
              .setProtectedHeader({ alg: 'RS256' })
              .setIssuer(scope.issuer)
              .setSubject(subject)
              .setAudience(tokenAudience)
              .setExpirationTime('5m')
              .sign(privateKey);
          let app;
          const readRun = async () =>
            (
              await admin.query(`
          SELECT j.execution, h.status, h.legacy_record AS history,
                 w.legacy_record AS hours, r.legacy_record AS employee
          FROM crm_entries.jobs j
          JOIN crm_crew.history h ON (h.company_id, h.job_id) = (j.company_id, j.opportunity_id)
          JOIN crm_crew.hours w ON (w.company_id, w.history_id) = (h.company_id, h.id)
          JOIN crm_crew.roster r ON (r.company_id, r.id) = (h.company_id, h.employee_id)
          WHERE h.id = 'history'
        `)
            ).rows[0];
          try {
            await admin.query(
              "INSERT INTO crm_access.companies VALUES ($1, 'test-air', 'Other test company')",
              [otherCompanyId],
            );
            class FixtureEntriesModule {}
            Module({
              providers: [
                {
                  provide: EntriesService,
                  useValue: { listEntries: () => [] },
                },
              ],
              exports: [EntriesService],
            })(FixtureEntriesModule);
            const module = await Test.createTestingModule({
              imports: [
                require('../src/finance/finance-contracts.module').FinanceContractsModule,
                require('../src/inventory/inventory.module').InventoryModule,
                require('../src/hub/company-hub.module').CompanyHubModule,
                EmployeesModule,
                PostgresEntriesModule,
                PostgresCommunicationsModule,
                PostgresAddressUsageModule,
                PostgresReconciliationModule,
              ],
            })
              .overrideModule(EntriesModule)
              .useModule(FixtureEntriesModule)
              .overrideProvider(EmployeesRepository)
              .useValue({
                loadSnapshot: async () => ({
                  roster: [],
                  hours: [],
                  history: [],
                }),
              })
              .overrideProvider(SYNTHETIC_POSTGRES_POOL)
              .useValue(pool)
              .overrideProvider(CompanyCalendarService)
              .useValue({
                listEvents: async (...args) => {
                  calendarRequests.push(args);
                  return [];
                },
                verifyBooking: async (...args) => {
                  calendarVerifications.push(args);
                  if (calendarFixture.error) throw calendarFixture.error;
                  await calendarFixture.beforeReply?.();
                  return calendarFixture.revision;
                },
                assertCancellationEnabled: () => {
                  if (!calendarFixture.deleteEnabled)
                    throw new ServiceUnavailableException(
                      'Fixture deletion disabled',
                    );
                },
                deleteVerifiedSyntheticBooking: async (...args) => {
                  calendarFixture.deletions.push(args);
                  if (calendarFixture.deleteError)
                    throw calendarFixture.deleteError;
                },
              })
              .overrideProvider(EntraTokenVerifier)
              .useValue({
                verifyAuthorization: (header) =>
                  verifyAccessToken(
                    extractBearerToken(header),
                    { issuer: scope.issuer },
                    audience,
                    async () => publicKey,
                  ),
              })
              .compile();
            app = module.createNestApplication({ logger: false });
            await app.init();
            const restoreBin = process.env.ECOGRAND_PG_RESTORE_TEST_BIN;
            await workflow.test('validates finance design boundaries on disposable PostgreSQL', async () => {
              const source = new URL(url);
              source.pathname = '/' + name;
              await require('./verify-finance-design.cjs').verifyFinanceDesign({
                admin, pool, scope, otherCompanyId, control, source,
                runtimeUrl: databaseUrl.href, restoreBin,
              });
            });
            if (restoreBin) {
              await workflow.test('reconciles application writes and exports after logical restore', async () => {
                const source = new URL(url);
                source.pathname = '/' + name;
                const writerUrl = new URL(databaseUrl.href);
                writerUrl.username = login;
                await require('./verify-storage-cutover.cjs').verifyIsolatedStorageCutover({
                  control,
                  source,
                  runtimeUrl: databaseUrl.href,
                  writerUrl: writerUrl.href,
                  restoreBin,
                  scope,
                  otherCompanyId,
                  ownerId,
                  ownerToken: await issueToken(scope.subject),
                  requesterToken: await issueToken('hub-requester'),
                  unexpiringToken: await new SignJWT({ scp: 'access_as_user' })
                    .setProtectedHeader({ alg: 'RS256' })
                    .setIssuer(scope.issuer)
                    .setSubject(scope.subject)
                    .setAudience(audience)
                    .sign(privateKey),
                  Test,
                  modules: [PostgresEntriesModule, PostgresAddressUsageModule, PostgresCommunicationsModule, PostgresReconciliationModule],
                  AuthModule: require('../src/auth/auth.module').AuthModule,
                  SyntheticPostgresModule: require('../src/postgres/synthetic-postgres.module').SyntheticPostgresModule,
                  poolToken: SYNTHETIC_POSTGRES_POOL,
                  verifier: EntraTokenVerifier,
                  verifyAuthorization: (header) => verifyAccessToken(extractBearerToken(header), { issuer: scope.issuer }, audience, async () => publicKey),
                  employeeController: require('../src/employees/postgres-job-runs.controller').PostgresJobRunsController,
                  employeeService: require('../src/employees/postgres-job-runs.service').PostgresJobRunsService,
                  loaders: (db) => [
                    () => importAddressUsage(db, mapping, address),
                    () => importEntries(db, company, entries),
                    () => importCrew(db, company, crew),
                    () => importCommunications(db, company, snapshot),
                  ],
                });
              });
              await workflow.test(
                'restores all four PostgreSQL stores and company access from a logical backup',
                async () => {
                  const {
                    withSyntheticPostgresRestore,
                  } = require('./synthetic-postgres-restore.cjs');
                  const {
                    withOwnerCompanyTransaction,
                  } = require('../src/postgres/company-transaction.ts');
                  const tables = [
                    'crm_access.memberships',
                    'crm_usage.address_accounts',
                    'crm_usage.address_monthly',
                    'crm_usage.address_imports',
                    'crm_usage.address_quota_groups',
                    'crm_entries.clients',
                    'crm_entries.opportunities',
                    'crm_entries.jobs',
                    'crm_entries.imports',
                    'crm_crew.roster',
                    'crm_crew.assignments',
                    'crm_crew.history',
                    'crm_crew.hours',
                    'crm_crew.imports',
                    'crm_communications.records',
                    'crm_communications.held_dispatches',
                    'crm_communications.imports',
                  ];
                  const fingerprint = async (db) => {
                    const result = [];
                    for (const table of tables) {
                      const { rows } = await db.query(
                        `SELECT count(*)::int AS count, md5(COALESCE(
                         string_agg(row_json, chr(10) ORDER BY row_json COLLATE "C"), '')) AS digest
                       FROM (SELECT to_jsonb(row)::text AS row_json FROM ${table} AS row) AS records`,
                      );
                      result.push({ table, ...rows[0] });
                    }
                    return result;
                  };
                  const visibleCampaigns = (db, companyId) =>
                    withOwnerCompanyTransaction(
                      db,
                      { ...scope, companyId },
                      'read',
                      async (client) => {
                        const { rows } = await client.query(
                          'SELECT campaign_id FROM crm_communications.held_dispatches ORDER BY campaign_id',
                        );
                        return rows.map((row) => row.campaign_id);
                      },
                    );

                  try {
                    await admin.query(
                      "INSERT INTO crm_entries.sources VALUES ($1, 'restore-test-air', $2)",
                      [otherCompanyId, 'c'.repeat(64)],
                    );
                    await admin.query(
                      'INSERT INTO crm_communications.sources (company_id, snapshot_sha256) VALUES ($1, $2)',
                      [otherCompanyId, 'c'.repeat(64)],
                    );
                    await admin.query(
                      "INSERT INTO crm_communications.held_dispatches VALUES ($1, 'restore-other', '{}')",
                      [otherCompanyId],
                    );
                    await admin.query(
                      "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'owner')",
                      [otherCompanyId, ownerId],
                    );

                    await admin.query(
                      "INSERT INTO crm_usage.address_quota_groups VALUES ('restore-quota', 7, 10)",
                    );
                    await admin.query(
                      "UPDATE crm_usage.address_accounts SET quota_group_key = 'restore-quota' WHERE company_id = $1 AND account_key = $2",
                      [scope.companyId, mapping.accountKey],
                    );
                    const before = await fingerprint(admin);
                    assert.ok(
                      before.every(({ count }) => count > 0),
                      'expected populated recovery fixtures',
                    );
                    const source = new URL(url);
                    source.pathname = '/' + name;
                    await withSyntheticPostgresRestore(
                      control,
                      source,
                      restoreBin,
                      async (restored) => {
                        const restoredAdmin = new Client({
                          connectionString: restored.href,
                        });
                        const runtimeUrl = new URL(databaseUrl);
                        runtimeUrl.pathname = restored.pathname;
                        const restoredPool = new Pool({
                          connectionString: runtimeUrl.href,
                          max: 1,
                        });
                        try {
                          await restoredAdmin.connect();
                          assert.deepEqual(
                            await fingerprint(restoredAdmin),
                            before,
                          );
                          assert.deepEqual(
                            await visibleCampaigns(
                              restoredPool,
                              scope.companyId,
                            ),
                            ['campaign'],
                          );
                          assert.deepEqual(
                            await visibleCampaigns(
                              restoredPool,
                              otherCompanyId,
                            ),
                            ['restore-other'],
                          );
                          assert.equal(
                            (
                              await restoredPool.query(
                                'SELECT campaign_id FROM crm_communications.held_dispatches',
                              )
                            ).rowCount,
                            0,
                          );
                          await assert.rejects(
                            restoredPool.query(
                              'SELECT payload FROM crm_communications.held_dispatches',
                            ),
                            { code: '42501' },
                          );

                          const quotaAfterRestore = await withOwnerCompanyTransaction(
                            restoredPool,
                            scope,
                            'write',
                            async (client) =>
                              client.query(
                                `SELECT crm_usage.reserve_address_request(id, '2026-01', 'autocomplete_requests', 100) AS reserved
                                 FROM crm_usage.address_accounts WHERE account_key = $1`,
                                [mapping.accountKey],
                              ),
                          );
                          assert.deepEqual(quotaAfterRestore.rows, [{ reserved: false }]);
                          await restoredAdmin.query(
                            'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
                            [scope.companyId, ownerId],
                          );
                          await assert.rejects(
                            visibleCampaigns(restoredPool, scope.companyId),
                            { status: 403 },
                          );
                          assert.deepEqual(
                            await visibleCampaigns(
                              restoredPool,
                              otherCompanyId,
                            ),
                            ['restore-other'],
                          );
                          assert.deepEqual(
                            await visibleCampaigns(pool, scope.companyId),
                            ['campaign'],
                          );
                        } finally {
                          await Promise.all([
                            restoredAdmin.end(),
                            restoredPool.end(),
                          ]);
                        }
                      },
                    );
                    let failedRestoreName;
                    await assert.rejects(
                      withSyntheticPostgresRestore(
                        control,
                        source,
                        restoreBin,
                        async (restored) => {
                          failedRestoreName = restored.pathname.slice(1);
                          throw new Error('fixture verification failed');
                        },
                      ),
                      /fixture verification failed/,
                    );
                    assert.ok(failedRestoreName);
                    assert.equal(
                      (
                        await control.query(
                          'SELECT 1 FROM pg_database WHERE datname = $1',
                          [failedRestoreName],
                        )
                      ).rowCount,
                      0,
                    );
                  } finally {
                    await admin.query(
                      "UPDATE crm_usage.address_accounts SET quota_group_key = NULL WHERE quota_group_key = 'restore-quota'",
                    );
                    await admin.query(
                      "DELETE FROM crm_usage.address_quota_groups WHERE group_key = 'restore-quota'",
                    );
                    await admin.query(
                      'DELETE FROM crm_communications.held_dispatches WHERE company_id = $1',
                      [otherCompanyId],
                    );
                    await admin.query(
                      'DELETE FROM crm_communications.sources WHERE company_id = $1',
                      [otherCompanyId],
                    );
                    await admin.query(
                      "DELETE FROM crm_entries.sources WHERE company_id = $1 AND source_id = 'restore-test-air'",
                      [otherCompanyId],
                    );
                    await admin.query(
                      'DELETE FROM crm_access.memberships WHERE company_id = $1 AND user_id = $2',
                      [otherCompanyId, ownerId],
                    );
                  }
                },
              );
            }
            const crewRequest = (method, path, token, companyId) => {
              const call = request(app.getHttpServer())
                [method](`/employees/postgres/companies/${companyId}/${path}`)
                .set('x-operator-role', 'owner');
              return token ? call.auth(token, { type: 'bearer' }) : call;
            };
            const post = (action, token, companyId = scope.companyId) =>
              crewRequest(
                'post',
                `history/history/${action}`,
                token,
                companyId,
              );
            const get = (token, companyId = scope.companyId, id = 'history') =>
              crewRequest(
                'get',
                `history/${encodeURIComponent(id)}`,
                token,
                companyId,
              );
            const listCrew = (collection, token, companyId = scope.companyId) =>
              crewRequest('get', collection, token, companyId);
            const list = (token, companyId = scope.companyId) =>
              listCrew('history', token, companyId);
            const ownerToken = await issueToken(scope.subject);
            const unknownToken = await issueToken('unknown');
            const wrongAudienceToken = await issueToken(
              scope.subject,
              'other-api',
            );
            await workflow.test(
              'summarizes all four stores through one company-scoped read',
              async () => {
                const summary = (token, companyId = scope.companyId) => {
                  const call = request(app.getHttpServer())
                    .get(
                      `/storage/postgres/companies/${companyId}/reconciliation`,
                    )
                    .set('x-operator-role', 'owner');
                  return token ? call.auth(token, { type: 'bearer' }) : call;
                };
                const own = {
                  companyId: scope.companyId,
                  addresses: {
                    accounts: 1,
                    counterRows: 1,
                    counterFingerprint: originalCounterFingerprint,
                    importedAccounts: 1,
                    importedCounterRows: 1,
                  },
                  entries: {
                    clients: 1,
                    clientDirectoryFingerprint:
                      importedClientDirectoryFingerprint,
                    opportunities: 1,
                    openOpportunities: 0,
                    acceptedOpportunities: 1,
                    acceptedQuoteCents: '12550',
                    acceptedQuotesNeedingReview: 0,
                    notProceedingOpportunities: 0,
                    opportunityFingerprint: importedOpportunityFingerprint,
                    jobs: 1,
                    jobsWithExecution: 0,
                    executionFingerprint: emptyFingerprint,
                    bookedJobs: 0,
                    bookingFingerprint:
                      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
                    importRecorded: true,
                  },
                  crew: {
                    roster: 1,
                    activeRoster: 1,
                    inactiveRoster: 0,
                    rosterFingerprint: importedRosterFingerprint,
                    history: 1,
                    scheduledHistory: 1,
                    completedHistory: 0,
                    cancelledHistory: 0,
                    historyFingerprint: importedHistoryFingerprint,
                    assignments: 1,
                    assignmentFingerprint: importedAssignmentFingerprint,
                    hourEntries: 1,
                    totalHours: '1.25',
                    hoursFingerprint: importedHoursFingerprint,
                    importRecorded: true,
                  },
                  communications: {
                    conversations: 1,
                    messages: 1,
                    chatRoutingFingerprint: importedChatRoutingFingerprint,
                    importedReadMarkers: 1,
                    importedReadMarkerFingerprint,
                    runtimeReadMarkers: 0,
                    importedSyncCursors: 1,
                    importedWebhookEvents: 1,
                    chatSyncFingerprint: importedChatSyncFingerprint,
                    importedQuoContacts: 1,
                    importedQuoPhoneLookups: 1,
                    quoContactIndexFingerprint:
                      importedQuoContactIndexFingerprint,
                    importedClientLinks: 1,
                    importedClientLinkFingerprint: importedLinkFingerprint,
                    runtimeClientLinks: 0,
                    importedSuppressions: 1,
                    importedSuppressionFingerprint,
                    runtimeSuppressions: 0,
                    heldDispatches: 1,
                    heldDispatchFingerprint: heldFingerprint('campaign'),
                    importedBroadcastCampaigns: 1,
                    importedBroadcastAuditRecords: 1,
                    importedBroadcastDeliveryEvents: 1,
                    broadcastHistoryFingerprint:
                      importedBroadcastHistoryFingerprint,
                    quoUsageMonths: 1,
                    quoUsageFingerprint: importedQuoUsageFingerprint,
                    importRecorded: true,
                  },
                };
                const empty = {
                  companyId: otherCompanyId,
                  addresses: {
                    accounts: 0,
                    counterRows: 0,
                    counterFingerprint: counterFingerprint(''),
                    importedAccounts: 0,
                    importedCounterRows: 0,
                  },
                  entries: {
                    clients: 0,
                    clientDirectoryFingerprint: emptyFingerprint,
                    opportunities: 0,
                    openOpportunities: 0,
                    acceptedOpportunities: 0,
                    acceptedQuoteCents: '0',
                    acceptedQuotesNeedingReview: 0,
                    notProceedingOpportunities: 0,
                    opportunityFingerprint: emptyFingerprint,
                    jobs: 0,
                    jobsWithExecution: 0,
                    executionFingerprint: emptyFingerprint,
                    bookedJobs: 0,
                    bookingFingerprint:
                      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
                    importRecorded: false,
                  },
                  crew: {
                    roster: 0,
                    activeRoster: 0,
                    inactiveRoster: 0,
                    rosterFingerprint: emptyFingerprint,
                    history: 0,
                    scheduledHistory: 0,
                    completedHistory: 0,
                    cancelledHistory: 0,
                    historyFingerprint: emptyFingerprint,
                    assignments: 0,
                    assignmentFingerprint: emptyFingerprint,
                    hourEntries: 0,
                    totalHours: '0',
                    hoursFingerprint: emptyFingerprint,
                    importRecorded: false,
                  },
                  communications: {
                    conversations: 0,
                    messages: 0,
                    chatRoutingFingerprint: emptyFingerprint,
                    importedReadMarkers: 0,
                    importedReadMarkerFingerprint: emptyFingerprint,
                    runtimeReadMarkers: 0,
                    importedSyncCursors: 0,
                    importedWebhookEvents: 0,
                    chatSyncFingerprint: emptyFingerprint,
                    importedQuoContacts: 0,
                    importedQuoPhoneLookups: 0,
                    quoContactIndexFingerprint: emptyFingerprint,
                    importedClientLinks: 0,
                    importedClientLinkFingerprint: emptyFingerprint,
                    runtimeClientLinks: 0,
                    importedSuppressions: 0,
                    importedSuppressionFingerprint: emptyFingerprint,
                    runtimeSuppressions: 0,
                    heldDispatches: 0,
                    heldDispatchFingerprint: emptyFingerprint,
                    importedBroadcastCampaigns: 0,
                    importedBroadcastAuditRecords: 0,
                    importedBroadcastDeliveryEvents: 0,
                    broadcastHistoryFingerprint: emptyFingerprint,
                    quoUsageMonths: 0,
                    quoUsageFingerprint: emptyFingerprint,
                    importRecorded: false,
                  },
                };
                await summary().expect(401);
                await summary(wrongAudienceToken).expect(401);
                await summary(unknownToken).expect(403);
                await summary(ownerToken, 'invalid-company').expect(400);
                await summary(ownerToken, otherCompanyId).expect(403);
                const captured = await summary(ownerToken)
                  .expect('Cache-Control', 'no-store')
                  .expect(200, own);
                const baseline = buildReconciliationBaseline(
                  archive,
                  scope.companyId,
                  mapping.accountKey,
                );
                assert.deepEqual(baseline, own);
                assert.deepEqual(
                  compareReconciliation(baseline, captured.body),
                  {
                    status: 'matched',
                    differences: [],
                  },
                );
                const {
                  rows: [originalClient],
                } = await admin.query(
                  'SELECT contact, contact_match_override FROM crm_entries.clients WHERE company_id = $1 AND legacy_key = $2',
                  [scope.companyId, clientEmail],
                );
                const setDirectoryContact = (contact, matchOverride) =>
                  admin.query(
                    'UPDATE crm_entries.clients SET contact = $3, contact_match_override = $4 WHERE company_id = $1 AND legacy_key = $2',
                    [scope.companyId, clientEmail, contact, matchOverride],
                  );
                try {
                  await setDirectoryContact(
                    originalClient.contact,
                    clientEmail,
                  );
                  const equivalent = await summary(ownerToken).expect(200);
                  assert.equal(
                    compareReconciliation(baseline, equivalent.body).status,
                    'matched',
                  );

                  const { phone, ...contactWithoutPhone } =
                    originalClient.contact;
                  assert.equal(phone, '');
                  for (const [contact, matchOverride] of [
                    [
                      { ...originalClient.contact, firstName: 'Clïent: test' },
                      null,
                    ],
                    [{ ...originalClient.contact, lastName: 'Updated' }, null],
                    [
                      { ...originalClient.contact, address: '2 Example St' },
                      null,
                    ],
                    [
                      { ...originalClient.contact, phone: '+15550101000' },
                      null,
                    ],
                    [
                      {
                        ...originalClient.contact,
                        email: 'updated@example.test',
                      },
                      null,
                    ],
                    [contactWithoutPhone, null],
                    [originalClient.contact, 'matching@example.test'],
                  ]) {
                    await setDirectoryContact(contact, matchOverride);
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: ['entries.clientDirectoryFingerprint'],
                      },
                    );
                  }
                } finally {
                  await setDirectoryContact(
                    originalClient.contact,
                    originalClient.contact_match_override,
                  );
                }

                const {
                  rows: [originalHistory],
                } = await admin.query(
                  "SELECT legacy_record, linked_hours_id, hours_worked FROM crm_crew.history WHERE company_id = $1 AND id = 'history'",
                  [scope.companyId],
                );
                const setHistory = ({
                  legacy_record,
                  linked_hours_id,
                  hours_worked,
                }) =>
                  admin.query(
                    `UPDATE crm_crew.history SET legacy_record = $2, linked_hours_id = $3, hours_worked = $4
                     WHERE company_id = $1 AND id = 'history'`,
                    [
                      scope.companyId,
                      legacy_record,
                      linked_hours_id,
                      hours_worked,
                    ],
                  );
                try {
                  await setHistory({
                    ...originalHistory,
                    hours_worked: '0.000',
                  });
                  const equivalent = await summary(ownerToken).expect(200);
                  assert.equal(
                    compareReconciliation(baseline, equivalent.body).status,
                    'matched',
                  );

                  for (const changes of [
                    {
                      legacy_record: {
                        ...originalHistory.legacy_record,
                        scheduledEnd: '2026-01-04T12:00:00Z',
                      },
                    },
                    {
                      legacy_record: {
                        ...originalHistory.legacy_record,
                        runStartedAt: archiveDate,
                      },
                    },
                    {
                      legacy_record: {
                        ...originalHistory.legacy_record,
                        runEndedAt: '2026-01-04T11:00:00Z',
                      },
                    },
                    { linked_hours_id: null },
                    { hours_worked: '0.125' },
                  ]) {
                    await setHistory({ ...originalHistory, ...changes });
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: ['crew.historyFingerprint'],
                      },
                    );
                  }
                } finally {
                  await setHistory(originalHistory);
                }

                const outsideScope = await pool.query(
                  'SELECT id FROM crm_crew.assignments',
                );
                assert.deepEqual(outsideScope.rows, []);

                const setAssignmentJob = (jobId) =>
                  admin.query(
                    "UPDATE crm_crew.assignments SET job_id = $2 WHERE company_id = $1 AND id = 'assignment'",
                    [scope.companyId, jobId],
                  );
                try {
                  await setAssignmentJob(null);
                  const unlink = await summary(ownerToken).expect(200);
                  assert.deepEqual(
                    compareReconciliation(baseline, unlink.body),
                    {
                      status: 'mismatch',
                      differences: ['crew.assignmentFingerprint'],
                    },
                  );

                  await setAssignmentJob('job');
                  await admin.query(
                    "INSERT INTO crm_crew.assignments (company_id, id, job_id) VALUES ($1, 'standalone:é', NULL)",
                    [scope.companyId],
                  );
                  const added = await summary(ownerToken).expect(200);
                  assert.deepEqual(
                    compareReconciliation(baseline, added.body),
                    {
                      status: 'mismatch',
                      differences: [
                        'crew.assignments',
                        'crew.assignmentFingerprint',
                      ],
                    },
                  );
                } finally {
                  await setAssignmentJob('job');
                  await admin.query(
                    "DELETE FROM crm_crew.assignments WHERE company_id = $1 AND id = 'standalone:é'",
                    [scope.companyId],
                  );
                }

                const setRoster = (rate, status, name) =>
                  admin.query(
                    `UPDATE crm_crew.roster SET hourly_rate = $2, status = $3,
                       legacy_record = jsonb_set(legacy_record, '{fullName}', to_jsonb($4::text))
                     WHERE company_id = $1 AND id = 'worker'`,
                    [scope.companyId, rate, status, name],
                  );
                try {
                  await setRoster('22.5000', 'active', 'Test Worker');
                  const equivalent = await summary(ownerToken).expect(200);
                  assert.equal(
                    compareReconciliation(baseline, equivalent.body).status,
                    'matched',
                  );

                  for (const [rate, name] of [
                    ['22.500000000000000001', 'Test Worker'],
                    ['22.5', 'Test: Workér'],
                  ]) {
                    await setRoster(rate, 'active', name);
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: ['crew.rosterFingerprint'],
                      },
                    );
                  }
                  await setRoster('22.5', 'inactive', 'Test Worker');
                  const inactive = await summary(ownerToken).expect(200);
                  assert.deepEqual(
                    compareReconciliation(baseline, inactive.body),
                    {
                      status: 'mismatch',
                      differences: [
                        'crew.activeRoster',
                        'crew.inactiveRoster',
                        'crew.rosterFingerprint',
                      ],
                    },
                  );
                } finally {
                  await setRoster('22.5', 'active', 'Test Worker');
                }

                const setHours = (hours, date, job) =>
                  admin.query(
                    "UPDATE crm_crew.hours SET hours = $2, work_date = $3, job_id = $4 WHERE company_id = $1 AND id = 'hours'",
                    [scope.companyId, hours, date, job],
                  );
                try {
                  await setHours('1.250000', '2026-01-04', 'job');
                  assert.equal(
                    compareReconciliation(
                      baseline,
                      (await summary(ownerToken).expect(200)).body,
                    ).status,
                    'matched',
                  );

                  for (const [date, job] of [
                    ['2026-01-05', 'job'],
                    ['2026-01-04', null],
                  ]) {
                    await setHours('1.25', date, job);
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: ['crew.hoursFingerprint'],
                      },
                    );
                  }

                  await setHours('1.25', '2026-01-04', 'job');
                  await admin.query(
                    `INSERT INTO crm_crew.hours (company_id, id, employee_id, hours, work_date, source, legacy_record)
                     SELECT company_id, 'additional-hours', employee_id, hours, work_date, 'manual', '{}'
                     FROM crm_crew.hours WHERE company_id = $1 AND id = 'hours'`,
                    [scope.companyId],
                  );
                  const beforeRedistribution =
                    await summary(ownerToken).expect(200);
                  await admin.query(
                    `UPDATE crm_crew.hours SET hours = CASE id WHEN 'hours' THEN 1.00 ELSE 1.50 END
                     WHERE company_id = $1 AND id IN ('hours', 'additional-hours')`,
                    [scope.companyId],
                  );
                  const redistributed = await summary(ownerToken).expect(200);
                  assert.deepEqual(
                    compareReconciliation(
                      beforeRedistribution.body,
                      redistributed.body,
                    ),
                    {
                      status: 'mismatch',
                      differences: ['crew.hoursFingerprint'],
                    },
                  );
                } finally {
                  await admin.query(
                    "DELETE FROM crm_crew.hours WHERE company_id = $1 AND id = 'additional-hours'",
                    [scope.companyId],
                  );
                  await setHours('1.25', '2026-01-04', 'job');
                }
                const suppressionKey = JSON.stringify([
                  'email',
                  suppressionValue,
                ]);
                const {
                  rows: [{ payload: originalSuppression }],
                } = await admin.query(
                  "SELECT payload FROM crm_communications.records WHERE company_id = $1 AND kind = 'suppression' AND legacy_key = $2",
                  [scope.companyId, suppressionKey],
                );
                const setSuppressionRecord = (record) =>
                  admin.query(
                    "UPDATE crm_communications.records SET payload = $3 WHERE company_id = $1 AND kind = 'suppression' AND legacy_key = $2",
                    [
                      scope.companyId,
                      suppressionKey,
                      { ...originalSuppression, record },
                    ],
                  );
                try {
                  await setSuppressionRecord({
                    ...originalSuppression.record,
                    reason: 'updated reason',
                  });
                  const reasonChanged = await summary(ownerToken).expect(200);
                  assert.equal(
                    compareReconciliation(baseline, reasonChanged.body).status,
                    'matched',
                  );

                  for (const change of [
                    { channel: 'sms' },
                    { value: 'replacement@example.test' },
                    { value: null },
                  ]) {
                    await setSuppressionRecord({
                      ...originalSuppression.record,
                      ...change,
                    });
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: [
                          'communications.importedSuppressionFingerprint',
                        ],
                      },
                    );
                  }
                } finally {
                  await setSuppressionRecord(originalSuppression.record);
                }

                const {
                  rows: [{ payload: originalDispatch }],
                } = await admin.query(
                  "SELECT payload FROM crm_communications.held_dispatches WHERE company_id = $1 AND campaign_id = 'campaign'",
                  [scope.companyId],
                );
                const setHeldDispatch = (originalId, id, payload) =>
                  admin.query(
                    'UPDATE crm_communications.held_dispatches SET campaign_id = $3, payload = $4 WHERE company_id = $1 AND campaign_id = $2',
                    [scope.companyId, originalId, id, payload],
                  );
                const renamedCampaign = 'replacement:campâign';
                try {
                  await setHeldDispatch('campaign', 'campaign', {});
                  await summary(ownerToken).expect(200, own);

                  await setHeldDispatch(
                    'campaign',
                    renamedCampaign,
                    originalDispatch,
                  );
                  const changed = await summary(ownerToken).expect(200);
                  assert.deepEqual(
                    compareReconciliation(baseline, changed.body),
                    {
                      status: 'mismatch',
                      differences: ['communications.heldDispatchFingerprint'],
                    },
                  );
                } finally {
                  await admin.query(
                    "UPDATE crm_communications.held_dispatches SET campaign_id = 'campaign', payload = $3 WHERE company_id = $1 AND campaign_id IN ('campaign', $2)",
                    [scope.companyId, renamedCampaign, originalDispatch],
                  );
                }

                const {
                  rows: [{ payload: originalQuoUsage }],
                } = await admin.query(
                  "SELECT payload FROM crm_communications.records WHERE company_id = $1 AND kind = 'monthly_usage' AND legacy_key = '2026-01'",
                  [scope.companyId],
                );
                const setQuoUsage = (payload) =>
                  admin.query(
                    "UPDATE crm_communications.records SET payload = $2 WHERE company_id = $1 AND kind = 'monthly_usage' AND legacy_key = '2026-01'",
                    [scope.companyId, payload],
                  );
                try {
                  for (const change of [
                    { month: '2026-02' },
                    { requests: Number.MAX_SAFE_INTEGER },
                    { successes: 1, failures: 2 },
                    { rate_limited: 1 },
                    { requests: '3' },
                  ]) {
                    await setQuoUsage({ ...originalQuoUsage, ...change });
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: ['communications.quoUsageFingerprint'],
                      },
                    );
                  }
                } finally {
                  await setQuoUsage(originalQuoUsage);
                }

                const { rows: chatRows } = await admin.query(
                  "SELECT kind, legacy_key, payload FROM crm_communications.records WHERE company_id = $1 AND kind IN ('conversation', 'message')",
                  [scope.companyId],
                );
                const conversation = chatRows.find(
                  ({ kind }) => kind === 'conversation',
                );
                const message = chatRows.find(({ kind }) => kind === 'message');
                const setChatRecord = ({ kind, legacy_key, payload }) =>
                  admin.query(
                    'UPDATE crm_communications.records SET payload = $4 WHERE company_id = $1 AND kind = $2 AND legacy_key = $3',
                    [scope.companyId, kind, legacy_key, payload],
                  );
                try {
                  await setChatRecord({
                    ...message,
                    payload: {
                      ...message.payload,
                      payload: {
                        ...message.payload.payload,
                        content: 'Changed content',
                      },
                    },
                  });
                  await summary(ownerToken).expect(200, own);

                  for (const [original, payload] of [
                    [
                      message,
                      {
                        ...message.payload,
                        conversation_id: 'different:thréad',
                      },
                    ],
                    [
                      conversation,
                      {
                        ...conversation.payload,
                        payload: {
                          ...conversation.payload.payload,
                          contactId: 'different-contact',
                        },
                      },
                    ],
                    [
                      conversation,
                      {
                        ...conversation.payload,
                        payload: {
                          ...conversation.payload.payload,
                          contactId: null,
                        },
                      },
                    ],
                  ]) {
                    await setChatRecord({ ...original, payload });
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: ['communications.chatRoutingFingerprint'],
                      },
                    );
                    await setChatRecord(original);
                  }
                } finally {
                  await setChatRecord(message);
                  await setChatRecord(conversation);
                }

                const markerKey = 'thread';
                const {
                  rows: [{ payload: originalReadMarker }],
                } = await admin.query(
                  "SELECT payload FROM crm_communications.records WHERE company_id = $1 AND kind = 'read_marker' AND legacy_key = $2",
                  [scope.companyId, markerKey],
                );
                const setReadMarker = (payload) =>
                  admin.query(
                    "UPDATE crm_communications.records SET payload = $3 WHERE company_id = $1 AND kind = 'read_marker' AND legacy_key = $2",
                    [scope.companyId, markerKey, payload],
                  );
                try {
                  for (const change of [
                    { last_read_at: '2026-01-03T11:00:00Z' },
                    { last_read_at: null },
                    { conversation_id: 'different:thréad' },
                  ]) {
                    await setReadMarker({ ...originalReadMarker, ...change });
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: [
                          'communications.importedReadMarkerFingerprint',
                        ],
                      },
                    );
                  }
                } finally {
                  await setReadMarker(originalReadMarker);
                }

                try {
                  for (let attempt = 0; attempt < 2; attempt += 1) {
                    await request(app.getHttpServer())
                      .put(
                        `/communications/postgres/companies/${scope.companyId}/chats/conversations/${markerKey}/read`,
                      )
                      .auth(ownerToken, { type: 'bearer' })
                      .send({ messageId: 'message' })
                      .expect(204);
                    const changed = await summary(ownerToken).expect(200);
                    assert.equal(
                      changed.body.communications.runtimeReadMarkers,
                      1,
                    );
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: ['communications.runtimeReadMarkers'],
                      },
                    );
                  }
                } finally {
                  await admin.query(
                    'DELETE FROM crm_communications.chat_read_markers WHERE company_id = $1 AND conversation_id = $2',
                    [scope.companyId, markerKey],
                  );
                }

                const {
                  rows: [{ payload: originalCursor }],
                } = await admin.query(
                  "SELECT payload FROM crm_communications.records WHERE company_id = $1 AND kind = 'cursor' AND legacy_key = 'messages'",
                  [scope.companyId],
                );
                const setCursor = (value) =>
                  admin.query(
                    "UPDATE crm_communications.records SET payload = $2 WHERE company_id = $1 AND kind = 'cursor' AND legacy_key = 'messages'",
                    [
                      scope.companyId,
                      { ...originalCursor, cursor_value: value },
                    ],
                  );
                const assertSyncDrift = async () => {
                  const changed = await summary(ownerToken).expect(200);
                  assert.deepEqual(
                    compareReconciliation(baseline, changed.body),
                    {
                      status: 'mismatch',
                      differences: ['communications.chatSyncFingerprint'],
                    },
                  );
                };
                try {
                  for (const cursor of ['replacement:chëckpoint', '', null]) {
                    await setCursor(cursor);
                    await assertSyncDrift();
                  }
                } finally {
                  await setCursor(originalCursor.cursor_value);
                }

                const eventKey = 'event-one';
                const replacementEventKey = 'replacement:evënt';
                const {
                  rows: [{ payload: originalEvent }],
                } = await admin.query(
                  "SELECT payload FROM crm_communications.records WHERE company_id = $1 AND kind = 'webhook_event' AND legacy_key = $2",
                  [scope.companyId, eventKey],
                );
                try {
                  await admin.query(
                    "UPDATE crm_communications.records SET payload = $3 WHERE company_id = $1 AND kind = 'webhook_event' AND legacy_key = $2",
                    [
                      scope.companyId,
                      eventKey,
                      {
                        ...originalEvent,
                        payload: { synthetic: 'changed content' },
                      },
                    ],
                  );
                  await summary(ownerToken).expect(200, own);
                  await admin.query(
                    "UPDATE crm_communications.records SET legacy_key = $3 WHERE company_id = $1 AND kind = 'webhook_event' AND legacy_key = $2",
                    [scope.companyId, eventKey, replacementEventKey],
                  );
                  await assertSyncDrift();
                } finally {
                  await admin.query(
                    "UPDATE crm_communications.records SET legacy_key = $2, payload = $4 WHERE company_id = $1 AND kind = 'webhook_event' AND legacy_key IN ($2, $3)",
                    [
                      scope.companyId,
                      eventKey,
                      replacementEventKey,
                      originalEvent,
                    ],
                  );
                }

                const { rows: contactIndex } = await admin.query(
                  "SELECT kind, legacy_key, payload FROM crm_communications.records WHERE company_id = $1 AND kind IN ('contact', 'phone_lookup')",
                  [scope.companyId],
                );
                const indexedContact = contactIndex.find(
                  ({ kind }) => kind === 'contact',
                );
                const phoneLookup = contactIndex.find(
                  ({ kind }) => kind === 'phone_lookup',
                );
                const setIndexPayload = ({ kind, legacy_key }, payload) =>
                  admin.query(
                    'UPDATE crm_communications.records SET payload = $4 WHERE company_id = $1 AND kind = $2 AND legacy_key = $3',
                    [scope.companyId, kind, legacy_key, payload],
                  );
                try {
                  await setIndexPayload(indexedContact, {
                    ...indexedContact.payload,
                    last_seen_at: archiveDate,
                  });
                  await summary(ownerToken).expect(200, own);

                  for (const [record, change] of [
                    [indexedContact, { stale_at: archiveDate }],
                    [phoneLookup, { contact_id: 'replacement:contáct' }],
                    [phoneLookup, { contact_id: null }],
                  ]) {
                    await setIndexPayload(record, {
                      ...record.payload,
                      ...change,
                    });
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: [
                          'communications.quoContactIndexFingerprint',
                        ],
                      },
                    );
                    await setIndexPayload(record, record.payload);
                  }
                } finally {
                  for (const record of contactIndex) {
                    await setIndexPayload(record, record.payload);
                  }
                }

                const { rows: broadcastHistory } = await admin.query(
                  "SELECT kind, legacy_key, payload FROM crm_communications.records WHERE company_id = $1 AND kind IN ('campaign', 'campaign_audit', 'campaign_event')",
                  [scope.companyId],
                );
                const setBroadcastRecord = (
                  { kind, legacy_key, payload },
                  changes,
                ) =>
                  admin.query(
                    'UPDATE crm_communications.records SET payload = $4 WHERE company_id = $1 AND kind = $2 AND legacy_key = $3',
                    [
                      scope.companyId,
                      kind,
                      legacy_key,
                      { ...payload, record: { ...payload.record, ...changes } },
                    ],
                  );
                const campaign = broadcastHistory.find(
                  ({ kind }) => kind === 'campaign',
                );
                const auditRecord = broadcastHistory.find(
                  ({ kind }) => kind === 'campaign_audit',
                );
                const deliveryEvent = broadcastHistory.find(
                  ({ kind }) => kind === 'campaign_event',
                );
                try {
                  await setBroadcastRecord(deliveryEvent, {
                    recipient: 'synthetic@example.test',
                    reason: 'changed detail',
                  });
                  await summary(ownerToken).expect(200, own);

                  for (const [record, changes] of [
                    [campaign, { status: 'cancelled' }],
                    [campaign, { channel: 'sms' }],
                    [auditRecord, { action: 'approved' }],
                    [deliveryEvent, { eventType: 'delivered' }],
                    [deliveryEvent, { channel: 'email' }],
                    [deliveryEvent, { campaignId: 'different-campaign' }],
                  ]) {
                    await setBroadcastRecord(record, changes);
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: [
                          'communications.broadcastHistoryFingerprint',
                        ],
                      },
                    );
                    await setBroadcastRecord(record);
                  }
                } finally {
                  for (const record of broadcastHistory)
                    await setBroadcastRecord(record);
                }

                const updateImportedLink = (contactId) =>
                  admin.query(
                    `UPDATE crm_communications.records
                     SET payload = jsonb_set(payload, '{quo_contact_id}', to_jsonb($2::text))
                     WHERE company_id = $1 AND kind = 'client_link'`,
                    [scope.companyId, contactId],
                  );
                try {
                  await updateImportedLink('different:contact-é');
                  const changed = await summary(ownerToken).expect(200);
                  assert.deepEqual(
                    compareReconciliation(baseline, changed.body),
                    {
                      status: 'mismatch',
                      differences: [
                        'communications.importedClientLinkFingerprint',
                      ],
                    },
                  );
                } finally {
                  await updateImportedLink('contact');
                }

                // Replace the imported record with an equivalent new runtime link.
                // The comparison must detect both changes even though the association is the same.
                const removedLink = await admin.query(
                  `DELETE FROM crm_communications.records WHERE company_id = $1 AND kind = 'client_link'
                   RETURNING legacy_key, client_key, payload`,
                  [scope.companyId],
                );
                const [{ legacy_key, client_key, payload }] = removedLink.rows;
                try {
                  await admin.query(
                    `INSERT INTO crm_communications.chat_client_links (company_id, contact_id, client_id)
                     SELECT company_id, $2, id FROM crm_entries.clients WHERE company_id = $1 AND legacy_key = $3`,
                    [scope.companyId, payload.quo_contact_id, client_key],
                  );
                  const replaced = await summary(ownerToken).expect(200);
                  assert.deepEqual(
                    compareReconciliation(baseline, replaced.body),
                    {
                      status: 'mismatch',
                      differences: [
                        'communications.importedClientLinks',
                        'communications.importedClientLinkFingerprint',
                        'communications.runtimeClientLinks',
                      ],
                    },
                  );
                } finally {
                  await admin.query(
                    'DELETE FROM crm_communications.chat_client_links WHERE company_id = $1 AND contact_id = $2',
                    [scope.companyId, payload.quo_contact_id],
                  );
                  await admin.query(
                    "INSERT INTO crm_communications.records (company_id, kind, legacy_key, client_key, payload) VALUES ($1, 'client_link', $2, $3, $4)",
                    [scope.companyId, legacy_key, client_key, payload],
                  );
                }

                const wrongAccountBaseline = buildReconciliationBaseline(
                  archive,
                  scope.companyId,
                  'different-account',
                );
                assert.deepEqual(
                  compareReconciliation(wrongAccountBaseline, captured.body),
                  {
                    status: 'mismatch',
                    differences: ['addresses.counterFingerprint'],
                  },
                );
                const setCounter = (month, metric, count) =>
                  admin.query(
                    'UPDATE crm_usage.address_monthly SET month_key = $2, metric = $3, count = $4 WHERE company_id = $1',
                    [scope.companyId, month, metric, count],
                  );
                try {
                  for (const [month, metric, count] of [
                    [
                      '2026-01',
                      'autocomplete_requests',
                      Number.MAX_SAFE_INTEGER,
                    ],
                    ['2026-02', 'autocomplete_requests', 7],
                    ['2026-01', 'place_details_requests', 7],
                  ]) {
                    await setCounter(month, metric, count);
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: ['addresses.counterFingerprint'],
                      },
                    );
                  }
                } finally {
                  await setCounter('2026-01', 'autocomplete_requests', 7);
                }

                const originalExecution = {
                  status: 'completed',
                  startedAt: archiveDate,
                  endedAt: '2026-01-04T11:15:00Z',
                  completedByRole: 'owner',
                  totalHours: 2.5,
                  crew: [
                    {
                      employeeId: 'worker',
                      fullName: 'Test Worker',
                      hoursWorked: 1.25,
                    },
                    {
                      employeeId: 'extra-worker',
                      fullName: 'Extra Worker',
                      hoursWorked: 1.25,
                    },
                  ],
                  updatedAt: '2026-01-04T11:15:00Z',
                };
                const executionArchive = await fixture(
                  workflow,
                  false,
                  undefined,
                  originalExecution,
                );
                const executionBaseline = buildReconciliationBaseline(
                  executionArchive,
                  scope.companyId,
                  mapping.accountKey,
                );
                const setExecution = (value) =>
                  admin.query(
                    "UPDATE crm_entries.jobs SET execution = $2 WHERE company_id = $1 AND opportunity_id = 'job'",
                    [scope.companyId, value],
                  );
                try {
                  await setExecution(originalExecution);
                  const executed = await summary(ownerToken).expect(200);
                  assert.equal(
                    compareReconciliation(executionBaseline, executed.body)
                      .status,
                    'matched',
                  );
                  assert.deepEqual(
                    compareReconciliation(baseline, executed.body),
                    {
                      status: 'mismatch',
                      differences: [
                        'entries.jobsWithExecution',
                        'entries.executionFingerprint',
                      ],
                    },
                  );

                  for (const change of [
                    { status: 'running', endedAt: null, completedByRole: null },
                    { startedAt: '2026-01-04T10:05:00.000Z' },
                    { endedAt: '2026-01-04T11:20:00Z' },
                    { completedByRole: 'manager' },
                    { totalHours: 2.75 },
                    {
                      crew: originalExecution.crew.map((member, index) => ({
                        ...member,
                        hoursWorked: index === 0 ? 1.5 : 1.0,
                      })),
                    },
                    {
                      crew: originalExecution.crew.map((member, index) => ({
                        ...member,
                        employeeId:
                          index === 0
                            ? 'replacement-worker'
                            : member.employeeId,
                      })),
                    },
                  ]) {
                    await setExecution({ ...originalExecution, ...change });
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(executionBaseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: ['entries.executionFingerprint'],
                      },
                    );
                  }
                } finally {
                  await setExecution(null);
                }

                const originalBooking = {
                  start: '2026-01-04T10:00:00.000Z',
                  end: '2026-01-04T11:00:00.000Z',
                  timeZone: 'America/Toronto',
                  eventId: 'event:é',
                };
                const bookedArchive = await fixture(
                  workflow,
                  false,
                  originalBooking,
                );
                const bookedBaseline = buildReconciliationBaseline(
                  bookedArchive,
                  scope.companyId,
                  mapping.accountKey,
                );
                const setCalendar = (value) =>
                  admin.query(
                    "UPDATE crm_entries.jobs SET calendar = $2 WHERE company_id = $1 AND opportunity_id = 'job'",
                    [scope.companyId, value],
                  );
                const previousBooking = await admin.query(
                  "SELECT calendar, calendar_revision FROM crm_entries.jobs WHERE company_id = $1 AND opportunity_id = 'job'",
                  [scope.companyId],
                );
                try {
                  await setCalendar(originalBooking);
                  const booked = await summary(ownerToken).expect(200);
                  assert.deepEqual(
                    compareReconciliation(bookedBaseline, booked.body),
                    {
                      status: 'matched',
                      differences: [],
                    },
                  );
                  assert.deepEqual(
                    compareReconciliation(baseline, booked.body),
                    {
                      status: 'mismatch',
                      differences: [
                        'entries.bookedJobs',
                        'entries.bookingFingerprint',
                      ],
                    },
                  );

                  for (const calendar of [
                    { ...originalBooking, start: '2026-01-04T10:01:00.000Z' },
                    { ...originalBooking, end: '2026-01-04T11:01:00.000Z' },
                    { ...originalBooking, timeZone: 'UTC' },
                    { ...originalBooking, eventId: '' },
                  ]) {
                    await setCalendar(calendar);
                    const drifted = await summary(ownerToken).expect(200);
                    assert.equal(drifted.body.entries.bookedJobs, 1);
                    assert.deepEqual(
                      compareReconciliation(bookedBaseline, drifted.body),
                      {
                        status: 'mismatch',
                        differences: ['entries.bookingFingerprint'],
                      },
                    );
                  }
                } finally {
                  await setCalendar(previousBooking.rows[0].calendar);
                  await admin.query(
                    "UPDATE crm_entries.jobs SET calendar_revision = $2 WHERE company_id = $1 AND opportunity_id = 'job'",
                    [
                      scope.companyId,
                      previousBooking.rows[0].calendar_revision,
                    ],
                  );
                }
                await summary(ownerToken).expect(200, own);
                const originalOpportunity = entries.opportunities[0];
                const setOpportunity = ({
                  client_id,
                  created_at,
                  status_changed_at,
                  accepted_at,
                }) =>
                  admin.query(
                    `UPDATE crm_entries.opportunities SET client_id = $2, created_at = $3,
                       status_changed_at = $4, accepted_at = $5 WHERE company_id = $1 AND id = 'job'`,
                    [
                      scope.companyId,
                      client_id,
                      created_at,
                      status_changed_at,
                      accepted_at,
                    ],
                  );
                const secondClientId = 'b'.repeat(64);
                await admin.query(
                  "INSERT INTO crm_entries.clients (company_id, id, legacy_key, contact) VALUES ($1, $2, 'opportunity-reconciliation-client', '{}')",
                  [scope.companyId, secondClientId],
                );
                try {
                  const comparison = (await summary(ownerToken).expect(200))
                    .body;
                  await setOpportunity({
                    ...originalOpportunity,
                    created_at: '2026-01-04T05:00:00-05:00',
                  });
                  const equivalent = await summary(ownerToken).expect(200);
                  assert.equal(
                    compareReconciliation(comparison, equivalent.body).status,
                    'matched',
                  );

                  for (const change of [
                    { client_id: secondClientId },
                    { created_at: '2026-01-04T10:00:00.000001Z' },
                    { status_changed_at: '2026-01-04T10:01:00Z' },
                    { accepted_at: '2026-01-04T10:01:00Z' },
                  ]) {
                    await setOpportunity({ ...originalOpportunity, ...change });
                    const changed = await summary(ownerToken).expect(200);
                    assert.deepEqual(
                      compareReconciliation(comparison, changed.body),
                      {
                        status: 'mismatch',
                        differences: ['entries.opportunityFingerprint'],
                      },
                    );
                  }
                } finally {
                  await setOpportunity(originalOpportunity);
                  await admin.query(
                    'DELETE FROM crm_entries.clients WHERE company_id = $1 AND id = $2',
                    [scope.companyId, secondClientId],
                  );
                }
                const changeQuote = (value) =>
                  admin.query(
                    `UPDATE crm_entries.opportunities
                   SET legacy_entry = jsonb_set(legacy_entry, '{form,jobValue}', to_jsonb($2::text))
                   WHERE company_id = $1 AND id = 'job'`,
                    [scope.companyId, value],
                  );
                try {
                  for (const value of [
                    ' $125.51 ',
                    '999999999999999999.99',
                    '1,250.00',
                    '125.501',
                    '125.50\n',
                  ]) {
                    await changeQuote(value);
                    const changed = await summary(ownerToken).expect(200);
                    const projected = acceptedQuoteTotals([
                      {
                        sales_status: 'accepted',
                        legacy_entry: { form: { jobValue: value } },
                      },
                    ]);
                    assert.equal(changed.body.entries.acceptedOpportunities, 1);
                    assert.equal(
                      changed.body.entries.acceptedQuoteCents,
                      projected.acceptedQuoteCents,
                    );
                    assert.equal(
                      changed.body.entries.acceptedQuotesNeedingReview,
                      projected.acceptedQuotesNeedingReview,
                    );
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      {
                        status: 'mismatch',
                        differences: projected.acceptedQuotesNeedingReview
                          ? [
                              'entries.acceptedQuoteCents',
                              'entries.acceptedQuotesNeedingReview',
                              'entries.opportunityFingerprint',
                            ]
                          : [
                              'entries.acceptedQuoteCents',
                              'entries.opportunityFingerprint',
                            ],
                      },
                    );
                  }
                } finally {
                  await changeQuote(
                    entries.opportunities[0].legacy_entry.form.jobValue,
                  );
                }
                await summary(ownerToken).expect(200, own);
                const changeStatuses = async (
                  salesStatus,
                  historyStatus,
                  acceptedAt = null,
                ) => {
                  await admin.query(
                    "UPDATE crm_entries.opportunities SET sales_status = $2, accepted_at = $3 WHERE company_id = $1 AND id = 'job'",
                    [scope.companyId, salesStatus, acceptedAt],
                  );
                  await admin.query(
                    "UPDATE crm_crew.history SET status = $2 WHERE company_id = $1 AND id = 'history'",
                    [scope.companyId, historyStatus],
                  );
                };
                try {
                  for (const [salesStatus, historyStatus, differences] of [
                    [
                      'not-proceeding',
                      'cancelled',
                      [
                        'entries.acceptedOpportunities',
                        'entries.acceptedQuoteCents',
                        'entries.notProceedingOpportunities',
                        'entries.opportunityFingerprint',
                        'crew.scheduledHistory',
                        'crew.cancelledHistory',
                        'crew.historyFingerprint',
                      ],
                    ],
                    [
                      'open',
                      'completed',
                      [
                        'entries.openOpportunities',
                        'entries.acceptedOpportunities',
                        'entries.acceptedQuoteCents',
                        'entries.opportunityFingerprint',
                        'crew.scheduledHistory',
                        'crew.completedHistory',
                        'crew.historyFingerprint',
                      ],
                    ],
                  ]) {
                    await changeStatuses(salesStatus, historyStatus);
                    const changed = await summary(ownerToken).expect(200);
                    assert.equal(
                      changed.body.entries.opportunities,
                      own.entries.opportunities,
                    );
                    assert.equal(changed.body.crew.history, own.crew.history);
                    assert.deepEqual(
                      compareReconciliation(baseline, changed.body),
                      { status: 'mismatch', differences },
                    );
                  }
                } finally {
                  await changeStatuses(
                    'accepted',
                    'scheduled',
                    entries.opportunities[0].accepted_at,
                  );
                }
                await summary(ownerToken).expect(200, own);
                const quotePeer = 'opportunity-reconciliation-quote';
                await admin.query(
                  `INSERT INTO crm_entries.opportunities
                     (company_id, id, client_id, sales_status, created_at, status_changed_at, accepted_at, legacy_entry)
                   SELECT company_id, $2, client_id, sales_status, created_at, status_changed_at, accepted_at, legacy_entry
                   FROM crm_entries.opportunities WHERE company_id = $1 AND id = 'job'`,
                  [scope.companyId, quotePeer],
                );
                try {
                  const before = await summary(ownerToken).expect(200);
                  await admin.query(
                    `UPDATE crm_entries.opportunities
                     SET legacy_entry = jsonb_set(legacy_entry, '{form,jobValue}',
                       to_jsonb(CASE id WHEN 'job' THEN '120.50' ELSE '130.50' END))
                     WHERE company_id = $1 AND id IN ('job', $2)`,
                    [scope.companyId, quotePeer],
                  );
                  const redistributed = await summary(ownerToken).expect(200);
                  assert.deepEqual(
                    compareReconciliation(before.body, redistributed.body),
                    {
                      status: 'mismatch',
                      differences: ['entries.opportunityFingerprint'],
                    },
                  );
                } finally {
                  await changeQuote(
                    originalOpportunity.legacy_entry.form.jobValue,
                  );
                  await admin.query(
                    'DELETE FROM crm_entries.opportunities WHERE company_id = $1 AND id = $2',
                    [scope.companyId, quotePeer],
                  );
                }
                for (const table of [
                  'crm_usage.address_imports',
                  'crm_entries.imports',
                  'crm_crew.imports',
                  'crm_communications.imports',
                ]) {
                  const result = await pool.query(
                    `SELECT company_id FROM ${table}`,
                  );
                  assert.equal(result.rowCount, 0);
                  await assert.rejects(
                    pool.query(`SELECT snapshot_sha256 FROM ${table}`),
                    { code: '42501' },
                  );
                  const writes = await pool.query(
                    "SELECT has_any_column_privilege(current_user, $1, 'INSERT') OR has_any_column_privilege(current_user, $1, 'UPDATE') OR has_table_privilege(current_user, $1, 'DELETE') AS allowed",
                    [table],
                  );
                  assert.equal(writes.rows[0].allowed, false);
                }
                const optOut = 'reconciliation-fixture@example.test';
                const accountKey = 'summary-empty-test-air';
                try {
                  await admin.query(
                    "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'employee')",
                    [otherCompanyId, ownerId],
                  );
                  await summary(ownerToken, otherCompanyId).expect(403);
                  await admin.query(
                    "UPDATE crm_access.memberships SET role = 'owner' WHERE company_id = $1 AND user_id = $2",
                    [otherCompanyId, ownerId],
                  );
                  await summary(ownerToken, otherCompanyId).expect(200, empty);

                  await admin.query(
                    "INSERT INTO crm_entries.sources VALUES ($1, 'summary-test-air', $2)",
                    [otherCompanyId, 'd'.repeat(64)],
                  );
                  await admin.query(
                    'INSERT INTO crm_communications.sources (company_id, snapshot_sha256) VALUES ($1, $2)',
                    [otherCompanyId, 'd'.repeat(64)],
                  );
                  const account = await admin.query(
                    "INSERT INTO crm_usage.address_accounts (company_id, provider, account_key) VALUES ($1, 'google', $2) RETURNING id",
                    [otherCompanyId, accountKey],
                  );
                  const registered = {
                    ...empty.addresses,
                    accounts: 1,
                    counterFingerprint: counterFingerprint(
                      `${accountKey}:-:-:-`,
                    ),
                  };
                  await summary(ownerToken, otherCompanyId).expect(200, {
                    ...empty,
                    addresses: registered,
                  });
                  await admin.query(
                    'INSERT INTO crm_usage.address_imports (company_id, account_id, snapshot_sha256, rows_sha256, row_count) VALUES ($1, $2, $3, $3, 0)',
                    [otherCompanyId, account.rows[0].id, 'd'.repeat(64)],
                  );
                  for (const table of [
                    'crm_entries.imports',
                    'crm_crew.imports',
                    'crm_communications.imports',
                  ]) {
                    await admin.query(
                      `INSERT INTO ${table} (company_id, snapshot_sha256) VALUES ($1, $2)`,
                      [otherCompanyId, 'd'.repeat(64)],
                    );
                  }
                  const emptyImported = {
                    companyId: otherCompanyId,
                    addresses: { ...registered, importedAccounts: 1 },
                    entries: { ...empty.entries, importRecorded: true },
                    crew: { ...empty.crew, importRecorded: true },
                    communications: {
                      ...empty.communications,
                      importRecorded: true,
                    },
                  };
                  await summary(ownerToken, otherCompanyId).expect(
                    200,
                    emptyImported,
                  );
                  await admin.query(
                    "INSERT INTO crm_communications.held_dispatches VALUES ($1, 'other-campaign', '{}')",
                    [otherCompanyId],
                  );
                  const record = await request(app.getHttpServer())
                    .post(
                      `/communications/postgres/companies/${scope.companyId}/suppressions/unsubscribe`,
                    )
                    .auth(ownerToken, { type: 'bearer' })
                    .send({ channel: 'email', email: optOut })
                    .expect(204);
                  assert.equal(record.text, '');
                  const afterWrite = await summary(ownerToken).expect(200, {
                    ...own,
                    communications: {
                      ...own.communications,
                      runtimeSuppressions: 1,
                    },
                  });
                  assert.deepEqual(
                    compareReconciliation(baseline, afterWrite.body),
                    {
                      status: 'mismatch',
                      differences: ['communications.runtimeSuppressions'],
                    },
                  );
                  await summary(ownerToken, otherCompanyId).expect(200, {
                    ...emptyImported,
                    communications: {
                      ...emptyImported.communications,
                      heldDispatches: 1,
                      heldDispatchFingerprint:
                        heldFingerprint('other-campaign'),
                    },
                  });
                  await admin.query(
                    'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                  await summary(ownerToken, otherCompanyId).expect(403);
                } finally {
                  await admin.query(
                    "DELETE FROM crm_communications.runtime_suppressions WHERE company_id = $1 AND channel = 'email' AND value = $2",
                    [scope.companyId, optOut],
                  );
                  for (const table of [
                    'crm_communications.imports',
                    'crm_crew.imports',
                    'crm_entries.imports',
                    'crm_usage.address_imports',
                  ]) {
                    await admin.query(
                      `DELETE FROM ${table} WHERE company_id = $1`,
                      [otherCompanyId],
                    );
                  }
                  await admin.query(
                    'DELETE FROM crm_usage.address_accounts WHERE company_id = $1 AND account_key = $2',
                    [otherCompanyId, accountKey],
                  );
                  await admin.query(
                    'DELETE FROM crm_communications.held_dispatches WHERE company_id = $1',
                    [otherCompanyId],
                  );
                  await admin.query(
                    'DELETE FROM crm_communications.sources WHERE company_id = $1',
                    [otherCompanyId],
                  );
                  await admin.query(
                    "DELETE FROM crm_entries.sources WHERE company_id = $1 AND source_id = 'summary-test-air'",
                    [otherCompanyId],
                  );
                  await admin.query(
                    'DELETE FROM crm_access.memberships WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                }
              },
            );
            await workflow.test(
              'reconciles imported Quo usage by month and company',
              async () => {
                const usage = (token, companyId = scope.companyId) => {
                  const call = request(app.getHttpServer())
                    .get(
                      `/communications/postgres/companies/${companyId}/chats/usage`,
                    )
                    .set('x-operator-role', 'owner');
                  return token ? call.auth(token, { type: 'bearer' }) : call;
                };
                const monthKey = '2026-01';
                const own = {
                  requests: 3,
                  successes: 2,
                  failures: 1,
                  rateLimited: 0,
                };
                const other = {
                  requests: Number.MAX_SAFE_INTEGER,
                  successes: 0,
                  failures: 4,
                  rateLimited: 7,
                };
                await usage().expect(401);
                await usage(wrongAudienceToken).expect(401);
                await usage(unknownToken).expect(403);
                await usage(ownerToken, otherCompanyId).expect(403);
                await usage(ownerToken)
                  .query({ month: monthKey })
                  .expect('Cache-Control', 'no-store')
                  .expect(200, { monthKey, usage: own });
                await usage(ownerToken)
                  .query({ month: '2026-02' })
                  .expect(200, { monthKey: '2026-02', usage: null });
                for (const month of [
                  '',
                  '2026-1',
                  '2026-13',
                  '2026-01\n',
                  [monthKey, '2026-02'],
                ]) {
                  await usage(ownerToken).query({ month }).expect(400);
                }
                const before = new Date().toISOString().slice(0, 7);
                const current = await usage(ownerToken).expect(200);
                assert.ok(
                  [before, new Date().toISOString().slice(0, 7)].includes(
                    current.body.monthKey,
                  ),
                );

                try {
                  await admin.query(
                    "INSERT INTO crm_entries.sources VALUES ($1, 'quo-usage-test-air', $2)",
                    [otherCompanyId, 'b'.repeat(64)],
                  );
                  await admin.query(
                    'INSERT INTO crm_communications.sources (company_id, snapshot_sha256) VALUES ($1, $2)',
                    [otherCompanyId, 'b'.repeat(64)],
                  );
                  await admin.query(
                    "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'employee')",
                    [otherCompanyId, ownerId],
                  );
                  await usage(ownerToken, otherCompanyId)
                    .query({ month: monthKey })
                    .expect(403);
                  await admin.query(
                    "UPDATE crm_access.memberships SET role = 'owner' WHERE company_id = $1 AND user_id = $2",
                    [otherCompanyId, ownerId],
                  );
                  for (const [month, data] of [
                    [monthKey, other],
                    [
                      '2026-02',
                      {
                        requests: 0,
                        successes: 0,
                        failures: 0,
                        rateLimited: 0,
                      },
                    ],
                  ]) {
                    const { rateLimited, ...counts } = data;
                    await admin.query(
                      "INSERT INTO crm_communications.records (company_id, kind, legacy_key, payload) VALUES ($1, 'monthly_usage', $2, $3)",
                      [
                        otherCompanyId,
                        month,
                        {
                          month,
                          ...counts,
                          rate_limited: rateLimited,
                          internalFixture: 'excluded',
                        },
                      ],
                    );
                  }
                  await usage(ownerToken, otherCompanyId)
                    .query({ month: monthKey })
                    .expect(200, { monthKey, usage: other });
                  await usage(ownerToken, otherCompanyId)
                    .query({ month: '2026-02' })
                    .expect(200, {
                      monthKey: '2026-02',
                      usage: {
                        requests: 0,
                        successes: 0,
                        failures: 0,
                        rateLimited: 0,
                      },
                    });
                  await usage(ownerToken)
                    .query({ month: monthKey })
                    .expect(200, { monthKey, usage: own });
                  await admin.query(
                    'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                  await usage(ownerToken, otherCompanyId)
                    .query({ month: monthKey })
                    .expect(403);
                } finally {
                  await admin.query(
                    "DELETE FROM crm_communications.records WHERE company_id = $1 AND kind = 'monthly_usage'",
                    [otherCompanyId],
                  );
                  await admin.query(
                    'DELETE FROM crm_communications.sources WHERE company_id = $1',
                    [otherCompanyId],
                  );
                  await admin.query(
                    "DELETE FROM crm_entries.sources WHERE company_id = $1 AND source_id = 'quo-usage-test-air'",
                    [otherCompanyId],
                  );
                  await admin.query(
                    'DELETE FROM crm_access.memberships WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                }
              },
            );
            await workflow.test(
              'reads imported address usage by company, account and month',
              async () => {
                const usage = (token, companyId = scope.companyId) => {
                  const call = request(app.getHttpServer())
                    .get(`/addresses/postgres/companies/${companyId}/usage`)
                    .set('x-operator-role', 'owner');
                  return token ? call.auth(token, { type: 'bearer' }) : call;
                };
                const counters = (
                  accountKey,
                  autocompleteRequests,
                  placeDetailsRequests,
                ) => ({
                  accountKey,
                  counts: { autocompleteRequests, placeDetailsRequests },
                });
                await usage().expect(401);
                await usage(wrongAudienceToken).expect(401);
                await usage(unknownToken).expect(403);
                await usage(ownerToken, otherCompanyId).expect(403);
                for (const month of [
                  '',
                  '2026-1',
                  '2026-13',
                  '2026-01\n',
                  ['2026-01', '2026-02'],
                ]) {
                  await usage(ownerToken).query({ month }).expect(400);
                }
                await usage(ownerToken)
                  .query({ month: '2026-01' })
                  .expect(200, {
                    monthKey: '2026-01',
                    accounts: [counters('google-test', 7, 0)],
                  });
                await usage(ownerToken)
                  .query({ month: '2026-02' })
                  .expect(200, {
                    monthKey: '2026-02',
                    accounts: [counters('google-test', 0, 0)],
                  });
                const before = new Date().toISOString().slice(0, 7);
                const current = await usage(ownerToken).expect(200);
                const after = new Date().toISOString().slice(0, 7);
                assert.ok([before, after].includes(current.body.monthKey));
                const emptyAccountKey = 'google-empty-fixture';
                const otherAccountKey = 'google-air-fixture';
                try {
                  await admin.query(
                    "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'employee')",
                    [otherCompanyId, ownerId],
                  );
                  await usage(ownerToken, otherCompanyId)
                    .query({ month: '2026-01' })
                    .expect(403);
                  await admin.query(
                    "UPDATE crm_access.memberships SET role = 'owner' WHERE company_id = $1 AND user_id = $2",
                    [otherCompanyId, ownerId],
                  );
                  await usage(ownerToken, otherCompanyId)
                    .query({ month: '2026-01' })
                    .expect(200, {
                      monthKey: '2026-01',
                      accounts: [],
                    });
                  await admin.query(
                    "INSERT INTO crm_usage.address_accounts (company_id, provider, account_key) VALUES ($1, 'google', $2)",
                    [scope.companyId, emptyAccountKey],
                  );
                  const otherAccount = await admin.query(
                    "INSERT INTO crm_usage.address_accounts (company_id, provider, account_key) VALUES ($1, 'google', $2) RETURNING id",
                    [otherCompanyId, otherAccountKey],
                  );
                  await admin.query(
                    "INSERT INTO crm_usage.address_monthly VALUES ($1, $2, '2026-01', 'place_details_requests', $3, now())",
                    [
                      otherCompanyId,
                      otherAccount.rows[0].id,
                      String(Number.MAX_SAFE_INTEGER),
                    ],
                  );

                  await usage(ownerToken, otherCompanyId)
                    .query({ month: '2026-01' })
                    .expect(200, {
                      monthKey: '2026-01',
                      accounts: [
                        counters(otherAccountKey, 0, Number.MAX_SAFE_INTEGER),
                      ],
                    });
                  await usage(ownerToken)
                    .query({ month: '2026-01' })
                    .expect(200, {
                      monthKey: '2026-01',
                      accounts: [
                        counters(emptyAccountKey, 0, 0),
                        counters('google-test', 7, 0),
                      ],
                    });
                  await admin.query(
                    'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                  await usage(ownerToken, otherCompanyId)
                    .query({ month: '2026-01' })
                    .expect(403);
                } finally {
                  await admin.query(
                    `DELETE FROM crm_usage.address_monthly AS usage USING crm_usage.address_accounts AS account
                   WHERE (usage.company_id, usage.account_id) = (account.company_id, account.id)
                     AND account.company_id = $1 AND account.account_key = $2`,
                    [otherCompanyId, otherAccountKey],
                  );
                  await admin.query(
                    'DELETE FROM crm_usage.address_accounts WHERE (company_id = $1 AND account_key = $2) OR (company_id = $3 AND account_key = $4)',
                    [
                      scope.companyId,
                      emptyAccountKey,
                      otherCompanyId,
                      otherAccountKey,
                    ],
                  );
                  await admin.query(
                    'DELETE FROM crm_access.memberships WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                }
              },
            );
            await workflow.test(
              'reserves address attempts through verified company ownership',
              async (fixture) => {
                const cutKey = 'google-reserve-cut';
                const airKey = 'google-reserve-air';
                const groupKey = 'reserve-shared-http';
                const metric = 'autocomplete_requests';
                const reserve = (
                  token,
                  companyId = scope.companyId,
                  accountKey = cutKey,
                ) => {
                  const call = request(app.getHttpServer())
                    .post(
                      `/addresses/postgres/companies/${companyId}/accounts/${encodeURIComponent(accountKey)}/reservations`,
                    )
                    .set('x-operator-role', 'owner');
                  return token ? call.auth(token, { type: 'bearer' }) : call;
                };
                const usage = (companyId) =>
                  request(app.getHttpServer())
                    .get(`/addresses/postgres/companies/${companyId}/usage`)
                    .auth(ownerToken, { type: 'bearer' });
                const provider = fixture.mock.method(
                  global,
                  'fetch',
                  async () => {
                    throw new Error(
                      'The reservation rehearsal must never call a provider.',
                    );
                  },
                );
                for (const [name, value] of Object.entries({
                  ADDRESS_AUTOCOMPLETE_CAP_MONTHLY: '100',
                  ADDRESS_DETAILS_CAP_MONTHLY: '1',
                })) {
                  const previous = process.env[name];
                  process.env[name] = value;
                  fixture.after(() => {
                    if (previous === undefined) delete process.env[name];
                    else process.env[name] = previous;
                  });
                }
                try {
                  await admin.query(
                    'INSERT INTO crm_usage.address_quota_groups VALUES ($1, 3, 5)',
                    [groupKey],
                  );
                  await admin.query(
                    `INSERT INTO crm_usage.address_accounts (company_id, provider, account_key, quota_group_key)
                     VALUES ($1, 'google', $2, $5), ($3, 'google', $4, $5)`,
                    [scope.companyId, cutKey, otherCompanyId, airKey, groupKey],
                  );
                  await reserve().send({ metric }).expect(401);
                  await reserve(wrongAudienceToken)
                    .send({ metric })
                    .expect(401);
                  await reserve(unknownToken).send({ metric }).expect(403);
                  await reserve(ownerToken, otherCompanyId, airKey)
                    .send({ metric })
                    .expect(403);
                  await reserve(ownerToken, scope.companyId, airKey)
                    .send({ metric })
                    .expect(404);
                  await reserve(ownerToken, scope.companyId, 'bogus')
                    .send({ metric })
                    .expect(404);
                  await reserve(ownerToken, scope.companyId, 'bad key')
                    .send({ metric })
                    .expect(400);
                  for (const bad of [
                    {},
                    [],
                    { metric: 'other' },
                    { metric, cap: 999 },
                    { metric, month: '2026-01' },
                  ]) {
                    await reserve(ownerToken).send(bad).expect(400);
                  }
                  await admin.query(
                    "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'employee')",
                    [otherCompanyId, ownerId],
                  );
                  await reserve(ownerToken, otherCompanyId, airKey)
                    .send({ metric })
                    .expect(403);
                  await admin.query(
                    "UPDATE crm_access.memberships SET role = 'owner' WHERE company_id = $1 AND user_id = $2",
                    [otherCompanyId, ownerId],
                  );

                  const first = await reserve(ownerToken)
                    .send({ metric })
                    .expect('Cache-Control', 'no-store')
                    .expect(200);
                  const { monthKey } = first.body;
                  assert.match(monthKey, /^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/);
                  assert.deepEqual(first.body, {
                    monthKey,
                    metric,
                    reserved: true,
                  });
                  await reserve(ownerToken, otherCompanyId, airKey)
                    .send({ metric })
                    .expect(200, { monthKey, metric, reserved: true });
                  const outcomes = await Promise.all(
                    Array.from({ length: 8 }, (_, index) =>
                      (index % 2 === 0
                        ? reserve(ownerToken)
                        : reserve(ownerToken, otherCompanyId, airKey)
                      )
                        .send({ metric })
                        .expect(200),
                    ),
                  );
                  assert.equal(
                    outcomes.filter(({ body }) => body.reserved === true)
                      .length,
                    1,
                  );
                  assert.ok(
                    outcomes.every(
                      ({ body }) =>
                        body.monthKey === monthKey && body.metric === metric,
                    ),
                  );
                  await reserve(ownerToken)
                    .send({ metric: 'place_details_requests' })
                    .expect(200, {
                      monthKey,
                      metric: 'place_details_requests',
                      reserved: true,
                    });
                  await reserve(ownerToken)
                    .send({ metric: 'place_details_requests' })
                    .expect(200, {
                      monthKey,
                      metric: 'place_details_requests',
                      reserved: false,
                    });

                  const cut = await usage(scope.companyId)
                    .query({ month: monthKey })
                    .expect(200);
                  const air = await usage(otherCompanyId)
                    .query({ month: monthKey })
                    .expect(200);
                  const cutCounts = cut.body.accounts.find(
                    ({ accountKey }) => accountKey === cutKey,
                  ).counts;
                  const airCounts = air.body.accounts.find(
                    ({ accountKey }) => accountKey === airKey,
                  ).counts;
                  assert.equal(
                    cutCounts.autocompleteRequests +
                      airCounts.autocompleteRequests,
                    3,
                  );
                  assert.equal(cutCounts.placeDetailsRequests, 1);
                  assert.equal(airCounts.placeDetailsRequests, 0);
                  const alerts = (companyId, token = ownerToken) =>
                    request(app.getHttpServer())
                      .get(`/addresses/postgres/companies/${companyId}/usage/alerts`)
                      .query({ month: monthKey })
                      .auth(token, { type: 'bearer' });
                  const cutAlerts = await alerts(scope.companyId)
                    .expect('Cache-Control', 'no-store')
                    .expect(200);
                  const detailsAlert = cutAlerts.body.accounts
                    .find(({ accountKey }) => accountKey === cutKey)
                    .alerts.find(({ metric }) => metric === 'placeDetailsRequests');
                  assert.deepEqual(detailsAlert, {
                    metric: 'placeDetailsRequests', count: 1, cap: 1, level: 'stopped',
                  });
                  assert.ok(cutAlerts.body.accounts.every(({ accountKey }) => accountKey !== airKey));
                  await alerts(scope.companyId, unknownToken).expect(403);
                  assert.ok(
                    cut.body.accounts.every(
                      ({ accountKey }) => accountKey !== airKey,
                    ),
                  );
                  assert.ok(
                    air.body.accounts.every(
                      ({ accountKey }) => accountKey !== cutKey,
                    ),
                  );

                  await admin.query(
                    'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                  await reserve(ownerToken, otherCompanyId, airKey)
                    .send({ metric: 'place_details_requests' })
                    .expect(403);
                  await alerts(otherCompanyId).expect(403);
                  assert.equal(provider.mock.callCount(), 0);
                } finally {
                  await admin.query(
                    `DELETE FROM crm_usage.address_monthly AS usage USING crm_usage.address_accounts AS account
                     WHERE (usage.company_id, usage.account_id) = (account.company_id, account.id)
                       AND account.quota_group_key = $1`,
                    [groupKey],
                  );
                  await admin.query(
                    'DELETE FROM crm_usage.address_accounts WHERE quota_group_key = $1',
                    [groupKey],
                  );
                  await admin.query(
                    'DELETE FROM crm_usage.address_quota_groups WHERE group_key = $1',
                    [groupKey],
                  );
                  await admin.query(
                    'DELETE FROM crm_access.memberships WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                }
              },
            );
            await workflow.test(
              'reconciles imported suppressions through the owner API',
              async () => {
                const list = (token, companyId = scope.companyId) => {
                  const call = request(app.getHttpServer())
                    .get(
                      `/communications/postgres/companies/${companyId}/suppressions`,
                    )
                    .set('x-operator-role', 'owner');
                  return token ? call.auth(token, { type: 'bearer' }) : call;
                };
                const imported = {
                  channel: 'email',
                  value: 'suppress@example.test',
                  reason: 'unsubscribe',
                  createdAt: null,
                  updatedAt: null,
                };
                await list().expect(401);
                await list(wrongAudienceToken).expect(401);
                await list(unknownToken).expect(403);
                await list(ownerToken, otherCompanyId).expect(403);
                await list(ownerToken)
                  .expect('Cache-Control', 'no-store')
                  .expect(200, {
                    items: [imported],
                    total: 1,
                    limit: 30,
                    offset: 0,
                  });
                await list(ownerToken).query({ channel: 'both' }).expect(400);
                await list(ownerToken)
                  .query({ channel: ['email', 'sms'] })
                  .expect(400);
                await list(ownerToken).query({ limit: 101 }).expect(400);
                await list(ownerToken).query({ offset: 5001 }).expect(400);

                const sms = {
                  channel: 'sms',
                  value: '+15550101000',
                  reason: 'stop',
                  createdAt: archiveDate,
                  updatedAt: archiveDate,
                };
                const other = { ...imported, reason: 'other-company-fixture' };
                const key = (record) =>
                  JSON.stringify([record.channel, record.value]);
                try {
                  await admin.query(
                    "INSERT INTO crm_entries.sources VALUES ($1, 'suppression-test-air', $2)",
                    [otherCompanyId, 'b'.repeat(64)],
                  );
                  await admin.query(
                    'INSERT INTO crm_communications.sources (company_id, snapshot_sha256) VALUES ($1, $2)',
                    [otherCompanyId, 'b'.repeat(64)],
                  );
                  for (const [companyId, record] of [
                    [scope.companyId, sms],
                    [otherCompanyId, other],
                  ]) {
                    await admin.query(
                      `INSERT INTO crm_communications.records (company_id, kind, legacy_key, payload)
                     VALUES ($1, 'suppression', $2, $3)`,
                      [companyId, key(record), { record }],
                    );
                  }

                  await list(ownerToken)
                    .query({ limit: 1, offset: 1 })
                    .expect(200, {
                      items: [sms],
                      total: 2,
                      limit: 1,
                      offset: 1,
                    });
                  await list(ownerToken)
                    .query({ channel: 'sms' })
                    .expect(200, {
                      items: [sms],
                      total: 1,
                      limit: 30,
                      offset: 0,
                    });
                  await list(ownerToken)
                    .query({ channel: 'email', offset: 1 })
                    .expect(200, {
                      items: [],
                      total: 1,
                      limit: 30,
                      offset: 1,
                    });

                  await admin.query(
                    "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'employee')",
                    [otherCompanyId, ownerId],
                  );
                  await list(ownerToken, otherCompanyId).expect(403);
                  await admin.query(
                    "UPDATE crm_access.memberships SET role = 'owner' WHERE company_id = $1 AND user_id = $2",
                    [otherCompanyId, ownerId],
                  );
                  await list(ownerToken, otherCompanyId).expect(200, {
                    items: [other],
                    total: 1,
                    limit: 30,
                    offset: 0,
                  });
                  await list(ownerToken)
                    .query({ channel: 'email' })
                    .expect(200, {
                      items: [imported],
                      total: 1,
                      limit: 30,
                      offset: 0,
                    });
                  await admin.query(
                    'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                  await list(ownerToken, otherCompanyId).expect(403);
                } finally {
                  await admin.query(
                    `DELETE FROM crm_communications.records WHERE kind = 'suppression'
                   AND ((company_id = $1 AND legacy_key = $2) OR (company_id = $3 AND legacy_key = $4))`,
                    [scope.companyId, key(sms), otherCompanyId, key(other)],
                  );
                  await admin.query(
                    'DELETE FROM crm_communications.sources WHERE company_id = $1',
                    [otherCompanyId],
                  );
                  await admin.query(
                    "DELETE FROM crm_entries.sources WHERE company_id = $1 AND source_id = 'suppression-test-air'",
                    [otherCompanyId],
                  );
                  await admin.query(
                    'DELETE FROM crm_access.memberships WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                }
              },
            );
            await workflow.test(
              'records PostgreSQL opt-outs without changing imported consent',
              async () => {
                const route = (
                  method,
                  token = ownerToken,
                  companyId = scope.companyId,
                ) => {
                  const base = `/communications/postgres/companies/${companyId}/suppressions`;
                  const call = request(app.getHttpServer())
                    [method](method === 'get' ? base : base + '/unsubscribe')
                    .set('x-operator-role', 'owner');
                  return token ? call.auth(token, { type: 'bearer' }) : call;
                };
                const both = {
                  channel: 'both',
                  email: ' New@Example.Test ',
                  phone: '+1 (555) 010-9999',
                  reason: 'requested',
                };
                const importedPhone = {
                  channel: 'sms',
                  value: '+1 (555) 010-1000',
                  reason: 'archived',
                };
                const legacyKey = JSON.stringify([
                  importedPhone.channel,
                  importedPhone.value,
                ]);
                const countWrites = async () =>
                  Number(
                    (
                      await admin.query(
                        'SELECT count(*) AS count FROM crm_communications.runtime_suppressions',
                      )
                    ).rows[0].count,
                  );
                await route('post', null).send(both).expect(401);
                await route('post', wrongAudienceToken).send(both).expect(401);
                await route('post', unknownToken).send(both).expect(403);
                await route('post', ownerToken, otherCompanyId)
                  .send(both)
                  .expect(403);
                await route('post')
                  .send({ ...both, phone: 'invalid' })
                  .expect(400);
                await route('post')
                  .send({ ...both, companyId: otherCompanyId })
                  .expect(400);
                assert.equal(await countWrites(), 0);
                await admin.query(
                  "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'owner')",
                  [otherCompanyId, ownerId],
                );
                try {
                  await route('post', ownerToken, otherCompanyId)
                    .send(both)
                    .expect(409);
                } finally {
                  await admin.query(
                    'DELETE FROM crm_access.memberships WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                }
                assert.equal(await countWrites(), 0);

                try {
                  await admin.query(
                    `INSERT INTO crm_communications.records (company_id, kind, legacy_key, payload)
                   VALUES ($1, 'suppression', $2, $3)`,
                    [scope.companyId, legacyKey, { record: importedPhone }],
                  );
                  await route('post')
                    .send({
                      channel: 'email',
                      email: ' SUPPRESS@EXAMPLE.TEST ',
                      reason: 'different',
                    })
                    .expect(204);
                  await route('post')
                    .send({
                      channel: 'sms',
                      phone: '5550101000',
                      reason: 'different',
                    })
                    .expect(204);
                  assert.equal(await countWrites(), 0);

                  await admin.query(`ALTER TABLE crm_communications.runtime_suppressions
                  ADD CONSTRAINT reject_fixture_sms CHECK (value <> '5550109999')`);
                  try {
                    await route('post').send(both).expect(500);
                    assert.equal(await countWrites(), 0);
                  } finally {
                    await admin.query(
                      'ALTER TABLE crm_communications.runtime_suppressions DROP CONSTRAINT reject_fixture_sms',
                    );
                  }

                  await Promise.all([
                    route('post').send(both).expect(204),
                    route('post').send(both).expect(204),
                  ]);
                  assert.equal(await countWrites(), 2);
                  const initial = await route('get').expect(200);
                  assert.equal(initial.body.total, 4);
                  assert.deepEqual(
                    initial.body.items.map(({ channel, value, reason }) => [
                      channel,
                      value,
                      reason,
                    ]),
                    [
                      ['email', 'new@example.test', 'requested'],
                      ['email', 'suppress@example.test', 'unsubscribe'],
                      ['sms', importedPhone.value, 'archived'],
                      ['sms', '5550109999', 'requested'],
                    ],
                  );
                  assert.match(initial.body.items[0].createdAt, /Z$/);
                  await route('post')
                    .send({ ...both, reason: 'late retry' })
                    .expect(204);
                  await route('get').expect(200, initial.body);
                  await route('get')
                    .query({ channel: 'sms', limit: 1, offset: 1 })
                    .expect(200, {
                      items: [initial.body.items[3]],
                      total: 2,
                      limit: 1,
                      offset: 1,
                    });
                } finally {
                  await admin.query(
                    "DELETE FROM crm_communications.records WHERE company_id = $1 AND kind = 'suppression' AND legacy_key = $2",
                    [scope.companyId, legacyKey],
                  );
                  await admin.query(
                    'DELETE FROM crm_communications.runtime_suppressions WHERE company_id = $1',
                    [scope.companyId],
                  );
                }
              },
            );
            await workflow.test(
              'inventories held campaigns without exposing dispatch payloads',
              async () => {
                const inventory = (token, companyId = scope.companyId) => {
                  const call = request(app.getHttpServer())
                    .get(
                      `/communications/postgres/companies/${companyId}/held-dispatches`,
                    )
                    .set('x-operator-role', 'owner');
                  return token ? call.auth(token, { type: 'bearer' }) : call;
                };
                const page = (
                  ids,
                  total = ids.length,
                  limit = 30,
                  offset = 0,
                ) => ({
                  items: ids.map((campaignId) => ({ campaignId })),
                  total,
                  limit,
                  offset,
                });
                await inventory().expect(401);
                await inventory(wrongAudienceToken).expect(401);
                await inventory(unknownToken).expect(403);
                await inventory(ownerToken, otherCompanyId).expect(403);
                await inventory(ownerToken).query({ limit: 0 }).expect(400);
                await inventory(ownerToken).query({ offset: 5001 }).expect(400);
                await inventory(ownerToken)
                  .expect('Cache-Control', 'no-store')
                  .expect(200, page(['campaign']));

                const withoutScope = await pool.query(
                  'SELECT campaign_id FROM crm_communications.held_dispatches',
                );
                assert.deepEqual(withoutScope.rows, []);
                await assert.rejects(
                  pool.query(
                    'SELECT payload FROM crm_communications.held_dispatches',
                  ),
                  { code: '42501' },
                );
                const writes = await pool.query(`
                SELECT has_table_privilege(current_user, 'crm_communications.held_dispatches', 'INSERT') AS insert_allowed,
                       has_any_column_privilege(current_user, 'crm_communications.held_dispatches', 'UPDATE') AS update_allowed,
                       has_table_privilege(current_user, 'crm_communications.held_dispatches', 'DELETE') AS delete_allowed
              `);
                assert.deepEqual(writes.rows[0], {
                  insert_allowed: false,
                  update_allowed: false,
                  delete_allowed: false,
                });

                try {
                  await admin.query(
                    "INSERT INTO crm_entries.sources VALUES ($1, 'held-dispatch-test-air', $2)",
                    [otherCompanyId, 'b'.repeat(64)],
                  );
                  await admin.query(
                    'INSERT INTO crm_communications.sources (company_id, snapshot_sha256) VALUES ($1, $2)',
                    [otherCompanyId, 'b'.repeat(64)],
                  );
                  await admin.query(
                    "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'employee')",
                    [otherCompanyId, ownerId],
                  );
                  await inventory(ownerToken, otherCompanyId).expect(403);
                  await admin.query(
                    "UPDATE crm_access.memberships SET role = 'owner' WHERE company_id = $1 AND user_id = $2",
                    [otherCompanyId, ownerId],
                  );
                  await inventory(ownerToken, otherCompanyId).expect(
                    200,
                    page([]),
                  );
                  for (const campaignId of ['campaign', 'foreign-only']) {
                    await admin.query(
                      'INSERT INTO crm_communications.held_dispatches VALUES ($1, $2, $3)',
                      [
                        otherCompanyId,
                        campaignId,
                        {
                          recipients: [{ email: 'private@example.test' }],
                          body: 'held test content',
                        },
                      ],
                    );
                  }

                  await inventory(ownerToken, otherCompanyId)
                    .query({ limit: 1, offset: 1 })
                    .expect(200, page(['foreign-only'], 2, 1, 1));
                  await inventory(ownerToken, otherCompanyId)
                    .query({ offset: 2 })
                    .expect(200, page([], 2, 30, 2));
                  await inventory(ownerToken).expect(200, page(['campaign']));
                  await admin.query(
                    'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                  await inventory(ownerToken, otherCompanyId).expect(403);
                } finally {
                  await admin.query(
                    'DELETE FROM crm_communications.held_dispatches WHERE company_id = $1',
                    [otherCompanyId],
                  );
                  await admin.query(
                    'DELETE FROM crm_communications.sources WHERE company_id = $1',
                    [otherCompanyId],
                  );
                  await admin.query(
                    "DELETE FROM crm_entries.sources WHERE company_id = $1 AND source_id = 'held-dispatch-test-air'",
                    [otherCompanyId],
                  );
                  await admin.query(
                    'DELETE FROM crm_access.memberships WHERE company_id = $1 AND user_id = $2',
                    [otherCompanyId, ownerId],
                  );
                }
                const archiveAfterReads = await admin.query(
                  'SELECT campaign_id, payload FROM crm_communications.held_dispatches WHERE company_id = $1',
                  [scope.companyId],
                );
                assert.deepEqual(archiveAfterReads.rows, snapshot.held);
              },
            );
            const chatRequest = (token, companyId = scope.companyId) => {
              const call = request(app.getHttpServer()).get(
                `/communications/postgres/companies/${companyId}/chats/conversations`,
              );
              return token ? call.auth(token, { type: 'bearer' }) : call;
            };
            await chatRequest().expect(401);
            await chatRequest(wrongAudienceToken).expect(401);
            await chatRequest(unknownToken).expect(403);
            await chatRequest(ownerToken, otherCompanyId).expect(403);
            const conversations = await chatRequest(ownerToken)
              .expect('Cache-Control', 'no-store')
              .expect(200);
            const importedClient = await admin.query(
              'SELECT id FROM crm_entries.clients WHERE company_id = $1 AND legacy_key = $2',
              [scope.companyId, clientEmail],
            );
            const linkedClientId = conversations.body.items[0].linkedClientId;
            const linkedSummary = (token, companyId = scope.companyId) => {
              const call = request(app.getHttpServer()).get(
                `/clients/postgres/companies/${companyId}/${linkedClientId}/summary`,
              );
              return token ? call.auth(token, { type: 'bearer' }) : call;
            };
            const context = await linkedSummary(ownerToken)
              .expect('Cache-Control', 'no-store')
              .expect(200);
            assert.equal(context.body.clientId, importedClient.rows[0].id);
            assert.equal(context.body.fullName, 'Synthetic Client');
            assert.equal(context.body.jobsCount, 1);
            assert.equal(Object.hasOwn(context.body, 'history'), false);
            await linkedSummary().expect(401);
            await linkedSummary(ownerToken, otherCompanyId).expect(403);

            assert.deepEqual(conversations.body, {
              items: [
                {
                  conversationId: 'thread',
                  linkedClientId: importedClient.rows[0].id,
                  displayName: 'Synthetic Contact',
                  participantPhone: '+15550101000',
                  lastMessageAt: '2026-01-04T12:00:00.000Z',
                  lastMessagePreview: 'Synthetic chat',
                  lastMessageDirection: 'inbound',
                  unreadCount: 1,
                },
              ],
              total: 1,
              limit: 30,
              offset: 0,
            });
            await chatRequest(ownerToken)
              .query({ query: 'synthetic', limit: 1 })
              .expect(200, {
                ...conversations.body,
                limit: 1,
              });
            await chatRequest(ownerToken)
              .query({ query: 'not present' })
              .expect(200, { items: [], total: 0, limit: 30, offset: 0 });
            await chatRequest(ownerToken).query({ limit: 101 }).expect(400);
            await workflow.test(
              'unlinked Chats preserves company scope and page totals',
              async (queueTest) => {
                const queue = (token, companyId = scope.companyId) => {
                  const call = request(app.getHttpServer())
                    .get(
                      `/communications/postgres/companies/${companyId}/chats/conversations/unlinked`,
                    )
                    .set('x-operator-role', 'owner');
                  return token ? call.auth(token, { type: 'bearer' }) : call;
                };
                await queue().expect(401);
                await queue(wrongAudienceToken).expect(401);
                await queue(unknownToken).expect(403);
                await queue(ownerToken, otherCompanyId).expect(403);
                await queue(ownerToken)
                  .expect('Cache-Control', 'no-store')
                  .expect(200, { items: [], total: 0, limit: 30, offset: 0 });
                await queue(ownerToken).query({ offset: 5001 }).expect(400);

                const conversationIds = [
                  'queue-with-contact',
                  'queue-no-contact',
                  'queue-no-date',
                ];
                try {
                  const records = [
                    [
                      'conversation',
                      conversationIds[0],
                      {
                        payload: {
                          contactId: 'unlinked-contact',
                          displayName: 'Pending Contact',
                        },
                      },
                    ],
                    [
                      'conversation',
                      conversationIds[1],
                      {
                        payload: {
                          displayName: 'No contact',
                          lastMessageAt: '2026-01-05T10:00:00Z',
                        },
                      },
                    ],
                    [
                      'conversation',
                      conversationIds[2],
                      { payload: { displayName: 'No activity' } },
                    ],
                    [
                      'message',
                      'queue-message',
                      {
                        conversation_id: conversationIds[0],
                        payload: {
                          direction: 'incoming',
                          from: '+15550101000',
                          content: 'Queue match %_',
                          createdAt: '2026-01-05T12:00:00Z',
                        },
                      },
                    ],
                  ];
                  for (const [kind, id, payload] of records) {
                    await admin.query(
                      `INSERT INTO crm_communications.records (company_id, kind, legacy_key, payload)
                     VALUES ($1, $2, $3, $4)`,
                      [scope.companyId, kind, id, payload],
                    );
                  }

                  const first = {
                    conversationId: conversationIds[0],
                    quoContactId: 'unlinked-contact',
                    displayName: 'Pending Contact',
                    participantPhone: '+15550101000',
                    lastMessageAt: '2026-01-05T12:00:00Z',
                    unreadCount: 1,
                  };
                  await queue(ownerToken)
                    .query({ limit: 1 })
                    .expect(200, {
                      items: [first],
                      total: 3,
                      limit: 1,
                      offset: 0,
                    });
                  const next = await queue(ownerToken)
                    .query({ limit: 2, offset: 1 })
                    .expect(200);
                  assert.equal(next.body.total, 3);
                  assert.deepEqual(
                    next.body.items.map((item) => item.conversationId),
                    conversationIds.slice(1),
                  );
                  assert.equal(next.body.items[0].quoContactId, null);
                  await queue(ownerToken).query({ offset: 5 }).expect(200, {
                    items: [],
                    total: 3,
                    limit: 30,
                    offset: 5,
                  });
                  await queue(ownerToken)
                    .query({ query: '  MATCH %_  ' })
                    .expect(200, {
                      items: [first],
                      total: 1,
                      limit: 30,
                      offset: 0,
                    });
                  await queue(ownerToken)
                    .query({ query: 'Synthetic Contact' })
                    .expect(200, {
                      items: [],
                      total: 0,
                      limit: 30,
                      offset: 0,
                    });
                  const all = await chatRequest(ownerToken).expect(200);
                  assert.equal(all.body.total, 4);
                  assert.ok(
                    all.body.items.some(
                      (item) =>
                        item.conversationId === 'thread' && item.linkedClientId,
                    ),
                  );
                  await queueTest.test(
                    'links a mirrored contact without replacing existing assignments',
                    async () => {
                      const link = (
                        token,
                        companyId = scope.companyId,
                        conversationId = conversationIds[0],
                      ) => {
                        const call = request(app.getHttpServer())
                          .put(
                            `/communications/postgres/companies/${companyId}/chats/conversations/${conversationId}/client-link`,
                          )
                          .set('x-operator-role', 'owner');
                        return token
                          ? call.auth(token, { type: 'bearer' })
                          : call;
                      };
                      const importedId = importedClient.rows[0].id;
                      const candidates = ['c'.repeat(64), 'd'.repeat(64)];
                      const foreignId = 'e'.repeat(64);
                      const secondContactThread = 'queue-second-contact';
                      try {
                        await admin.query(
                          'INSERT INTO crm_entries.sources VALUES ($1, $2, $3)',
                          [
                            otherCompanyId,
                            'chat-link-test-air',
                            'a'.repeat(64),
                          ],
                        );
                        for (const [companyId, id] of [
                          ...candidates.map((id) => [scope.companyId, id]),
                          [otherCompanyId, foreignId],
                        ]) {
                          await admin.query(
                            'INSERT INTO crm_entries.clients (company_id, id, legacy_key, contact) VALUES ($1, $2, $3, $4)',
                            [companyId, id, id, {}],
                          );
                        }
                        await admin.query(
                          `INSERT INTO crm_communications.records (company_id, kind, legacy_key, payload)
                         VALUES ($1, 'conversation', $2, $3)`,
                          [
                            scope.companyId,
                            secondContactThread,
                            { payload: { contactId: 'second-test-contact' } },
                          ],
                        );

                        await link()
                          .send({ clientId: candidates[0] })
                          .expect(401);
                        await link(unknownToken)
                          .send({ clientId: candidates[0] })
                          .expect(403);
                        await link(ownerToken, otherCompanyId)
                          .send({ clientId: candidates[0] })
                          .expect(403);
                        await link(ownerToken)
                          .send({ clientId: 123 })
                          .expect(400);
                        await link(ownerToken)
                          .send({ clientId: foreignId })
                          .expect(404);
                        await link(ownerToken, scope.companyId, 'missing')
                          .send({ clientId: candidates[0] })
                          .expect(404);
                        await link(
                          ownerToken,
                          scope.companyId,
                          conversationIds[1],
                        )
                          .send({ clientId: candidates[0] })
                          .expect(409);
                        await link(ownerToken)
                          .send({ clientId: importedId })
                          .expect(409);
                        await link(ownerToken, scope.companyId, 'thread')
                          .send({ clientId: candidates[0] })
                          .expect(409);
                        await link(ownerToken, scope.companyId, 'thread')
                          .send({ clientId: importedId })
                          .expect(204);

                        const outcomes = await Promise.all(
                          candidates.map((clientId) =>
                            link(ownerToken).send({ clientId }),
                          ),
                        );
                        assert.deepEqual(
                          outcomes.map(({ status }) => status).sort(),
                          [204, 409],
                        );
                        const linkedId =
                          candidates[
                            outcomes.findIndex(({ status }) => status === 204)
                          ];
                        await link(ownerToken)
                          .send({ clientId: linkedId })
                          .expect(204);
                        await link(
                          ownerToken,
                          scope.companyId,
                          secondContactThread,
                        )
                          .send({ clientId: linkedId })
                          .expect(409);
                        const listed = await chatRequest(ownerToken)
                          .query({ query: linkedId })
                          .expect(200);
                        assert.equal(listed.body.total, 1);
                        assert.equal(
                          listed.body.items[0].conversationId,
                          conversationIds[0],
                        );
                        assert.equal(
                          listed.body.items[0].linkedClientId,
                          linkedId,
                        );
                        await queue(ownerToken)
                          .query({ query: 'Pending Contact' })
                          .expect(200, {
                            items: [],
                            total: 0,
                            limit: 30,
                            offset: 0,
                          });
                        const saved = await admin.query(
                          'SELECT client_id FROM crm_communications.chat_client_links WHERE company_id = $1',
                          [scope.companyId],
                        );
                        assert.deepEqual(saved.rows, [{ client_id: linkedId }]);
                        const linkPath = (companyId, conversationId) =>
                          `/communications/postgres/companies/${companyId}/chats/conversations/${conversationId}/client-link`;
                        const inspectLink = (
                          conversationId = conversationIds[0],
                        ) =>
                          request(app.getHttpServer())
                            .get(linkPath(scope.companyId, conversationId))
                            .auth(ownerToken, { type: 'bearer' });
                        const unlink = (
                          token,
                          companyId = scope.companyId,
                          conversationId = conversationIds[0],
                        ) => {
                          const call = request(app.getHttpServer())
                            .delete(linkPath(companyId, conversationId))
                            .set('x-operator-role', 'owner');
                          return token
                            ? call.auth(token, { type: 'bearer' })
                            : call;
                        };
                        const current = await inspectLink().expect(200);
                        assert.equal(current.body.clientId, linkedId);
                        assert.equal(current.body.source, 'runtime');
                        assert.equal(
                          current.headers.etag,
                          `"${current.body.revision}"`,
                        );
                        const revision = current.headers.etag;
                        await inspectLink('thread').expect(200, {
                          clientId: importedId,
                          source: 'imported',
                          revision: null,
                        });
                        await unlink().set('If-Match', revision).expect(401);
                        await unlink(unknownToken)
                          .set('If-Match', revision)
                          .expect(403);
                        await unlink(ownerToken, otherCompanyId)
                          .set('If-Match', revision)
                          .expect(403);
                        await unlink(ownerToken).expect(400);
                        await unlink(ownerToken)
                          .set('If-Match', '*')
                          .expect(400);
                        await unlink(ownerToken, scope.companyId, 'missing')
                          .set('If-Match', revision)
                          .expect(404);
                        await unlink(ownerToken, scope.companyId, 'thread')
                          .set('If-Match', revision)
                          .expect(409);
                        await Promise.all([
                          unlink(ownerToken)
                            .set('If-Match', revision)
                            .expect(204),
                          unlink(ownerToken)
                            .set('If-Match', revision)
                            .expect(204),
                        ]);
                        await inspectLink().expect(200, {
                          clientId: null,
                          source: null,
                          revision: null,
                        });
                        const preservedMessages = await request(app.getHttpServer())
                          .get(
                            `/communications/postgres/companies/${scope.companyId}/chats/conversations/${conversationIds[0]}/messages`,
                          )
                          .auth(ownerToken, { type: 'bearer' })
                          .expect(200);
                        assert.deepEqual(
                          preservedMessages.body.items.map(({ messageId }) => messageId),
                          ['queue-message'],
                        );
                        const preservedClient = await request(app.getHttpServer())
                          .get(`/clients/postgres/companies/${scope.companyId}/${linkedId}/summary`)
                          .auth(ownerToken, { type: 'bearer' })
                          .expect(200);
                        assert.equal(preservedClient.body.clientId, linkedId);
                        const restored = await queue(ownerToken)
                          .query({ query: 'Pending Contact' })
                          .expect(200);
                        assert.equal(restored.body.total, 1);
                        assert.equal(
                          restored.body.items[0].conversationId,
                          conversationIds[0],
                        );

                        await link(ownerToken)
                          .send({ clientId: linkedId })
                          .expect(204);
                        const recreated = await inspectLink().expect(200);
                        assert.notEqual(recreated.headers.etag, revision);
                        await unlink(ownerToken)
                          .set('If-Match', revision)
                          .expect(412);
                        await inspectLink().expect(200, recreated.body);
                        await unlink(ownerToken)
                          .set('If-Match', recreated.headers.etag)
                          .expect(204);
                        await inspectLink('thread').expect(200, {
                          clientId: importedId,
                          source: 'imported',
                          revision: null,
                        });
                      } finally {
                        await admin.query(
                          'DELETE FROM crm_communications.chat_client_links WHERE company_id = $1 AND client_id = ANY($2::text[])',
                          [scope.companyId, candidates],
                        );
                        await admin.query(
                          "DELETE FROM crm_communications.records WHERE company_id = $1 AND kind = 'conversation' AND legacy_key = $2",
                          [scope.companyId, secondContactThread],
                        );
                        await admin.query(
                          'DELETE FROM crm_entries.clients WHERE (company_id = $1 AND id = ANY($2::text[])) OR (company_id = $3 AND id = $4)',
                          [
                            scope.companyId,
                            candidates,
                            otherCompanyId,
                            foreignId,
                          ],
                        );
                        await admin.query(
                          'DELETE FROM crm_entries.sources WHERE company_id = $1 AND source_id = $2',
                          [otherCompanyId, 'chat-link-test-air'],
                        );
                      }
                    },
                  );
                } finally {
                  await admin.query(
                    `DELETE FROM crm_communications.records WHERE company_id = $1
                   AND ((kind = 'conversation' AND legacy_key = ANY($2::text[]))
                     OR (kind = 'message' AND legacy_key = 'queue-message'))`,
                    [scope.companyId, conversationIds],
                  );
                }
              },
            );
            const messagesRequest = (token, companyId, conversationId) => {
              const call = request(app.getHttpServer()).get(
                `/communications/postgres/companies/${companyId}/chats/conversations/${encodeURIComponent(conversationId)}/messages`,
              );
              return token ? call.auth(token, { type: 'bearer' }) : call;
            };
            await messagesRequest(ownerToken, scope.companyId, 'thread')
              .expect('Cache-Control', 'no-store')
              .expect(200, {
                conversationId: 'thread',
                items: [
                  {
                    messageId: 'message',
                    conversationId: 'thread',
                    direction: 'inbound',
                    content: 'Synthetic chat',
                    from: '+15550101000',
                    to: null,
                    createdAt: '2026-01-04T12:00:00.000Z',
                  },
                ],
                total: 1,
                limit: 30,
                offset: 0,
              });
            await messagesRequest(
              ownerToken,
              scope.companyId,
              'missing',
            ).expect(404);
            await messagesRequest(ownerToken, otherCompanyId, 'thread').expect(
              403,
            );
            const markChatRead = (
              token,
              companyId = scope.companyId,
              id = 'thread',
            ) => {
              const call = request(app.getHttpServer())
                .put(
                  `/communications/postgres/companies/${companyId}/chats/conversations/${id}/read`,
                )
                .set('x-operator-role', 'owner');
              return token ? call.auth(token, { type: 'bearer' }) : call;
            };
            await markChatRead().send({ messageId: 'message' }).expect(401);
            await markChatRead(unknownToken)
              .send({ messageId: 'message' })
              .expect(403);
            await markChatRead(ownerToken, otherCompanyId)
              .send({ messageId: 'message' })
              .expect(403);
            await markChatRead(ownerToken, scope.companyId, 'missing')
              .send({ messageId: 'message' })
              .expect(404);
            await markChatRead(ownerToken)
              .send({ messageId: 'missing' })
              .expect(404);
            await markChatRead(ownerToken)
              .send({ messageId: 'message', readAt: '2099-01-01' })
              .expect(400);

            try {
              for (const [id, createdAt] of [
                ['older-read-marker-fixture', '2026-01-04T06:00:00-05:00'],
                ['newer-read-marker-fixture', '2026-01-04T08:00:00-05:00'],
                ['invalid-read-marker-fixture', '2026-02-31T12:00:00Z'],
              ]) {
                await admin.query(
                  `INSERT INTO crm_communications.records (company_id, kind, legacy_key, payload)
                   VALUES ($1, 'message', $2, $3)`,
                  [
                    scope.companyId,
                    id,
                    {
                      conversation_id: 'thread',
                      payload: { createdAt, direction: 'incoming' },
                    },
                  ],
                );
              }
              await markChatRead(ownerToken)
                .send({ messageId: 'invalid-read-marker-fixture' })
                .expect(409);
              await Promise.all([
                markChatRead(ownerToken)
                  .send({ messageId: 'message' })
                  .expect(204),
                markChatRead(ownerToken)
                  .send({ messageId: 'older-read-marker-fixture' })
                  .expect(204),
              ]);
              await markChatRead(ownerToken)
                .send({ messageId: 'older-read-marker-fixture' })
                .expect(204);
              const remaining = await chatRequest(ownerToken).expect(200);
              assert.equal(remaining.body.items[0].unreadCount, 2);
              await markChatRead(ownerToken)
                .send({ messageId: 'newer-read-marker-fixture' })
                .expect(204);
              const afterNewer = await chatRequest(ownerToken).expect(200);
              assert.equal(afterNewer.body.items[0].unreadCount, 1);
            } finally {
              await admin.query(
                `DELETE FROM crm_communications.records
                 WHERE company_id = $1 AND kind = 'message'
                   AND legacy_key = ANY($2::text[])`,
                [
                  scope.companyId,
                  [
                    'older-read-marker-fixture',
                    'newer-read-marker-fixture',
                    'invalid-read-marker-fixture',
                  ],
                ],
              );
            }

            const chatWritePrivilege = await pool.query(
              "SELECT has_table_privilege(current_user, 'crm_communications.records', 'INSERT') AS allowed",
            );
            assert.equal(chatWritePrivilege.rows[0].allowed, false);
            const entryRequest = (token, companyId = scope.companyId, id) => {
              const suffix =
                id === undefined ? '' : '/' + encodeURIComponent(id);
              const call = request(app.getHttpServer())
                .get(`/entries/postgres/companies/${companyId}${suffix}`)
                .set('x-operator-role', 'owner');
              return token ? call.auth(token, { type: 'bearer' }) : call;
            };
            await entryRequest().expect(401);
            await entryRequest(wrongAudienceToken).expect(401);
            await entryRequest(unknownToken).expect(403);
            await entryRequest(ownerToken, otherCompanyId).expect(403);
            await entryRequest(ownerToken, otherCompanyId, 'job').expect(403);
            await entryRequest(ownerToken, scope.companyId, 'missing').expect(
              404,
            );
            await entryRequest(ownerToken, scope.companyId, '\0').expect(400);
            await entryRequest(ownerToken, 'invalid').expect(400);
            await entryRequest(ownerToken)
              .query('salesStatus=open&salesStatus=accepted')
              .expect(400);
            await entryRequest(ownerToken)
              .query({ salesStatus: 'invalid' })
              .expect(400);
            await entryRequest(ownerToken).query({ limit: 101 }).expect(400);
            await entryRequest(ownerToken).query({ after: '' }).expect(400);
            await entryRequest(ownerToken)
              .query({ salesStatus: 'open' })
              .expect(200, {
                records: [],
                nextCursor: null,
              });
            const entry = (
              await entryRequest(ownerToken, scope.companyId, 'job').expect(200)
            ).body;
            assert.equal(entry.salesStatus, 'accepted');
            const importedEntry = entries.opportunities.find(
              ({ id }) => id === 'job',
            );
            assert.equal(entry.createdAt, importedEntry.created_at);
            assert.equal(
              entry.salesStatusChangedAt,
              importedEntry.status_changed_at,
            );
            assert.equal(entry.acceptedAt, importedEntry.accepted_at);
            await entryRequest(ownerToken)
              .query({ salesStatus: 'accepted' })
              .expect(200, {
                records: [entry],
                nextCursor: null,
              });
            const calendarRange = {
              timeMin: '2026-12-01T00:00:00Z',
              timeMax: '2026-12-30T00:00:00Z',
            };
            const calendarList = (companyId, token) => {
              const call = request(app.getHttpServer()).get(
                `/calendar/postgres/companies/${companyId}/events`,
              );
              return token ? call.auth(token, { type: 'bearer' }) : call;
            };
            await calendarList(scope.companyId)
              .query(calendarRange)
              .expect(401);
            await calendarList(scope.companyId, unknownToken)
              .query(calendarRange)
              .expect(403);
            await calendarList(otherCompanyId, ownerToken)
              .query(calendarRange)
              .expect(403);
            await calendarList(scope.companyId, ownerToken)
              .query({ ...calendarRange, timeMax: '2027-12-01T00:00:00Z' })
              .expect(400);
            await calendarList(scope.companyId, ownerToken)
              .query({ ...calendarRange, timeMin: '2026-11-31T00:00:00Z' })
              .expect(400);
            assert.deepEqual(calendarRequests, []);
            await calendarList(scope.companyId, ownerToken)
              .query(calendarRange)
              .expect(200, []);
            assert.deepEqual(calendarRequests, [
              [
                scope.companyId,
                {
                  timeMin: '2026-12-01T00:00:00.000Z',
                  timeMax: '2026-12-30T00:00:00.000Z',
                },
              ],
            ]);
            const scheduled = await readRun();
            const lifecycleReport = (token, companyId = scope.companyId) =>
              crewRequest('get', 'reporting/lifecycle', token, companyId);
            await lifecycleReport().expect(401);
            await lifecycleReport(wrongAudienceToken).expect(401);
            await lifecycleReport(unknownToken).expect(403);
            await lifecycleReport(ownerToken, otherCompanyId).expect(403);
            await lifecycleReport(ownerToken)
              .query('from=2026-01-04&from=2026-01-05')
              .expect(400);
            await lifecycleReport(ownerToken)
              .query({ from: 'invalid' })
              .expect(400);
            await lifecycleReport(ownerToken)
              .query({ from: '2026-01-05', to: '2026-01-04' })
              .expect(400);
            const initialReport = await lifecycleReport(ownerToken).expect(200);
            assert.equal(initialReport.body.perEmployee.length, 1);
            assert.equal(
              initialReport.body.perEmployee[0].employeeId,
              scheduled.employee.id,
            );
            assert.deepEqual(initialReport.body.window, {
              from: null,
              to: null,
            });
            assert.equal(initialReport.body.totals.totalTracked, 1);
            const jobOptions = (token, companyId = scope.companyId) =>
              listCrew('job-options', token, companyId);
            await jobOptions().expect(401);
            await jobOptions(wrongAudienceToken).expect(401);
            await jobOptions(unknownToken).expect(403);
            await jobOptions(ownerToken, otherCompanyId).expect(403);
            await jobOptions(ownerToken).expect(200, []);
            const calendar = {
              start: scheduled.history.scheduledStart,
              end: scheduled.history.scheduledEnd,
            };
            await admin.query(
              'UPDATE crm_entries.jobs SET calendar = $3 WHERE company_id = $1 AND opportunity_id = $2',
              [scope.companyId, 'job', calendar],
            );
            const scheduledOptions = await jobOptions(ownerToken).expect(200);
            assert.equal(scheduledOptions.body.length, 1);
            const [scheduledOption] = scheduledOptions.body;
            assert.equal(scheduledOption.entryId, 'job');
            assert.equal(scheduledOption.clientName, 'Synthetic Client');
            assert.equal(scheduledOption.siteLabel, 'Trim');
            assert.equal(scheduledOption.scheduledStart, calendar.start);
            assert.equal(scheduledOption.scheduledEnd, calendar.end);
            assert.equal(scheduledOption.executionStatus, 'scheduled');
            await listCrew('readiness').expect(401);
            await listCrew('readiness', wrongAudienceToken).expect(401);
            await listCrew('readiness', unknownToken).expect(403);
            await listCrew('readiness', ownerToken, otherCompanyId).expect(403);
            const initialReadiness = await listCrew(
              'readiness',
              ownerToken,
            ).expect(200);
            assert.equal(initialReadiness.body.length, 1);
            assert.equal(
              initialReadiness.body[0].employeeId,
              scheduled.employee.id,
            );
            assert.equal(initialReadiness.body[0].completedJobsCount, 0);
            await listCrew('assignments', ownerToken).expect(404);
            for (const [collection, record] of [
              ['roster', scheduled.employee],
              ['hours', scheduled.hours],
            ]) {
              await listCrew(collection).expect(401);
              await listCrew(collection, ownerToken, otherCompanyId).expect(
                403,
              );
              await listCrew(collection, ownerToken)
                .query({ limit: 0 })
                .expect(400);
              await listCrew(collection, ownerToken).expect(200, {
                records: [record],
                nextCursor: null,
              });
            }
            await get().expect(401);
            await get(wrongAudienceToken).expect(401);
            await get(unknownToken).expect(403);
            await get(ownerToken, otherCompanyId).expect(403);
            await get(ownerToken, scope.companyId, 'missing').expect(404);
            await get(ownerToken).expect(200, scheduled.history);
            await list().expect(401);
            await list(wrongAudienceToken).expect(401);
            await list(unknownToken).expect(403);
            await list(ownerToken, otherCompanyId).expect(403);
            await list(ownerToken).query({ limit: 101 }).expect(400);
            await list(ownerToken).query('limit=1&limit=2').expect(400);
            await list(ownerToken).query({ after: '' }).expect(400);
            await list(ownerToken).expect(200, {
              records: [scheduled.history],
              nextCursor: null,
            });
            await post('start').expect(401);
            await post('start', wrongAudienceToken).expect(401);
            await post('start', unknownToken).expect(403);
            await post('start', ownerToken, otherCompanyId).expect(403);
            assert.deepEqual(await readRun(), scheduled);

            const updateSchedule = (
              token,
              companyId = scope.companyId,
              id = 'history',
            ) =>
              crewRequest('patch', `history/${id}/schedule`, token, companyId);
            const revisedSchedule = {
              siteLabel: '  Rescheduled site  ',
              address: '2 Example St',
              scheduledStart: '2026-01-05T10:00:00.000Z',
              scheduledEnd: '2026-01-05T12:30:00.000Z',
            };
            await updateSchedule().send(revisedSchedule).expect(401);
            await updateSchedule(wrongAudienceToken)
              .send(revisedSchedule)
              .expect(401);
            await updateSchedule(unknownToken)
              .send(revisedSchedule)
              .expect(403);
            await updateSchedule(ownerToken, otherCompanyId)
              .send(revisedSchedule)
              .expect(403);
            await updateSchedule(ownerToken, scope.companyId, 'missing')
              .send(revisedSchedule)
              .expect(404);
            await updateSchedule(ownerToken).send({}).expect(400);
            await updateSchedule(ownerToken)
              .send({ scheduledEnd: 42 })
              .expect(400);
            await updateSchedule(ownerToken)
              .send({ companyId: otherCompanyId })
              .expect(400);
            await updateSchedule(ownerToken)
              .send({ scheduledEnd: scheduled.history.scheduledStart })
              .expect(400);
            await admin.query(`
              CREATE FUNCTION crm_crew.reject_test_hours() RETURNS trigger LANGUAGE plpgsql AS $$
              BEGIN RAISE EXCEPTION 'test hours failure'; END;
              $$;
              CREATE TRIGGER reject_test_hours BEFORE UPDATE ON crm_crew.hours
              FOR EACH ROW EXECUTE FUNCTION crm_crew.reject_test_hours();
            `);
            await updateSchedule(ownerToken).send(revisedSchedule).expect(500);
            assert.deepEqual(await readRun(), scheduled);
            await admin.query(
              'DROP TRIGGER reject_test_hours ON crm_crew.hours',
            );
            const updatedSchedule = await updateSchedule(ownerToken)
              .send(revisedSchedule)
              .expect(200);
            const rescheduled = await readRun();
            assert.deepEqual(updatedSchedule.body, rescheduled.history);
            assert.equal(rescheduled.history.siteLabel, 'Rescheduled site');
            assert.equal(rescheduled.history.address, revisedSchedule.address);
            assert.equal(
              rescheduled.history.scheduledStart,
              revisedSchedule.scheduledStart,
            );
            assert.equal(
              rescheduled.history.scheduledEnd,
              revisedSchedule.scheduledEnd,
            );
            assert.equal(rescheduled.history.hoursWorked, 2.5);
            assert.equal(rescheduled.hours.hours, 2.5);
            assert.equal(
              rescheduled.hours.siteLabel,
              rescheduled.history.siteLabel,
            );
            assert.equal(rescheduled.hours.workDate, '2026-01-05');
            await jobOptions(ownerToken).expect(200, [scheduledOption]);

            const earlyEmployee = {
              ...scheduled.employee,
              id: 'worker-early',
              fullName: 'Worker Leaving Early',
            };
            const earlyHistory = {
              ...scheduled.history,
              id: 'zz-early-history',
              employeeId: earlyEmployee.id,
              linkedHoursEntryId: 'hours-early',
            };
            const earlyHours = {
              ...scheduled.hours,
              id: earlyHistory.linkedHoursEntryId,
              employeeId: earlyEmployee.id,
              historyEntryId: earlyHistory.id,
            };
            await admin.query('BEGIN');
            await admin.query(
              `INSERT INTO crm_crew.roster (company_id, id, hourly_rate, status, legacy_record)
               VALUES ($1, $2, $3, $4, $5)`,
              [
                scope.companyId,
                earlyEmployee.id,
                earlyEmployee.hourlyRate,
                earlyEmployee.status,
                earlyEmployee,
              ],
            );
            await admin.query(
              `INSERT INTO crm_crew.history (company_id, id, employee_id, job_id, assignment_id, linked_hours_id, hours_worked, status, legacy_record)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
              [
                scope.companyId,
                earlyHistory.id,
                earlyHistory.employeeId,
                earlyHistory.jobEntryId,
                earlyHistory.assignmentId,
                earlyHours.id,
                earlyHistory.hoursWorked,
                earlyHistory.status,
                earlyHistory,
              ],
            );
            await admin.query(
              `INSERT INTO crm_crew.hours (company_id, id, employee_id, job_id, assignment_id, history_id, hours, work_date, source, legacy_record)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
              [
                scope.companyId,
                earlyHours.id,
                earlyHours.employeeId,
                earlyHours.jobEntryId,
                earlyHours.assignmentId,
                earlyHours.historyEntryId,
                earlyHours.hours,
                earlyHours.workDate,
                earlyHours.source,
                earlyHours,
              ],
            );
            await admin.query('COMMIT');
            const clockOut = (
              token,
              companyId = scope.companyId,
              id = earlyHistory.id,
            ) =>
              crewRequest('post', `history/${id}/clock-out`, token, companyId);
            await clockOut().expect(401);
            await clockOut(wrongAudienceToken).expect(401);
            await clockOut(unknownToken).expect(403);
            await clockOut(ownerToken, otherCompanyId).expect(403);
            await clockOut(ownerToken, scope.companyId, 'missing').expect(404);
            await clockOut(ownerToken).send({ reason: 42 }).expect(400);
            await clockOut(ownerToken).expect(409);

            const starts = await Promise.all([
              post('start', ownerToken),
              post('start', ownerToken),
            ]);
            assert.deepEqual(
              starts.map((result) => result.status).sort(),
              [201, 409],
            );
            const running = await readRun();
            const completeHistory = (
              token,
              companyId = scope.companyId,
              id = 'history',
            ) =>
              crewRequest(
                'post',
                `history/${encodeURIComponent(id)}/complete`,
                token,
                companyId,
              );
            await completeHistory().expect(401);
            await completeHistory(wrongAudienceToken).expect(401);
            await completeHistory(unknownToken).expect(403);
            await completeHistory(ownerToken, otherCompanyId).expect(403);
            await completeHistory(
              ownerToken,
              scope.companyId,
              'missing',
            ).expect(404);
            await completeHistory(ownerToken).expect(409);
            const cancel = (
              token,
              companyId = scope.companyId,
              id = 'history',
            ) =>
              crewRequest(
                'post',
                `history/${encodeURIComponent(id)}/cancel`,
                token,
                companyId,
              );
            await cancel().expect(401);
            await cancel(wrongAudienceToken).expect(401);
            await cancel(unknownToken).expect(403);
            await cancel(ownerToken, otherCompanyId).expect(403);
            await cancel(ownerToken, scope.companyId, 'missing').expect(404);
            await cancel(ownerToken).expect(409);
            await updateSchedule(ownerToken)
              .send({ siteLabel: 'Active change' })
              .expect(409);
            assert.deepEqual(await readRun(), running);
            assert.equal(running.execution.status, 'running');
            assert.equal(running.history.runStartedAt, running.hours.clockInAt);
            assert.equal(running.execution.startedAt, running.hours.clockInAt);
            await get(ownerToken).expect(200, running.history);
            await jobOptions(ownerToken).expect(200, [
              {
                ...scheduledOption,
                status: 'scheduled',
                executionStatus: 'running',
              },
            ]);
            const runningReadiness = await listCrew(
              'readiness',
              ownerToken,
            ).expect(200);
            assert.equal(runningReadiness.body[0].readinessState, 'scheduled');
            assert.equal(runningReadiness.body[0].scheduledJobsCount, 1);
            assert.equal(
              runningReadiness.body[0].upcomingWindows[0].jobId,
              running.history.id,
            );

            await admin.query(`
            CREATE TRIGGER reject_test_hours BEFORE UPDATE ON crm_crew.hours
            FOR EACH ROW EXECUTE FUNCTION crm_crew.reject_test_hours();
          `);
            const finish = () =>
              post('end', ownerToken).send({ completionNote: 'Finished' });
            const earlyRunning = (
              await get(ownerToken, scope.companyId, earlyHistory.id).expect(
                200,
              )
            ).body;
            await clockOut(ownerToken)
              .send({ reason: 'Leaving early' })
              .expect(500);
            await get(ownerToken, scope.companyId, earlyHistory.id).expect(
              200,
              earlyRunning,
            );
            await finish().expect(500);
            assert.deepEqual(await readRun(), running);
            await admin.query(
              'DROP TRIGGER reject_test_hours ON crm_crew.hours',
            );

            await admin.query(
              'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
              [scope.companyId, ownerId],
            );
            await finish().expect(403);
            await lifecycleReport(ownerToken).expect(403);
            await completeHistory(ownerToken).expect(403);
            await cancel(ownerToken).expect(403);
            await updateSchedule(ownerToken).send(revisedSchedule).expect(403);
            await clockOut(ownerToken).expect(403);
            await get(ownerToken).expect(403);
            await list(ownerToken).expect(403);
            await listCrew('roster', ownerToken).expect(403);
            await listCrew('hours', ownerToken).expect(403);
            await listCrew('readiness', ownerToken).expect(403);
            await jobOptions(ownerToken).expect(403);
            assert.deepEqual(await readRun(), running);
            await admin.query(
              'UPDATE crm_access.memberships SET revoked_at = NULL WHERE company_id = $1 AND user_id = $2',
              [scope.companyId, ownerId],
            );
            const earlyResults = await Promise.all([
              clockOut(ownerToken).send({ reason: '  Leaving early  ' }),
              clockOut(ownerToken).send({ reason: '  Leaving early  ' }),
            ]);
            assert.deepEqual(
              earlyResults.map(({ status }) => status).sort(),
              [201, 409],
            );
            const earlyCompleted = earlyResults.find(
              ({ status }) => status === 201,
            ).body;
            const [earlyCompletedHistory] = earlyCompleted.updatedHistory;
            const [earlyCompletedHours] = earlyCompleted.updatedHours;
            assert.equal(earlyCompleted.runEndedAt, null);
            assert.equal(earlyCompletedHistory.status, 'completed');
            assert.equal(
              earlyCompletedHistory.runClockOutReason,
              'Leaving early',
            );
            assert.equal(earlyCompletedHours.correctionNote, 'Leaving early');
            assert.equal(
              earlyCompletedHours.clockOutAt,
              earlyCompletedHistory.runEndedAt,
            );
            assert.equal(
              earlyCompletedHours.hours,
              earlyCompletedHistory.hoursWorked,
            );
            await get(ownerToken, scope.companyId, earlyHistory.id).expect(
              200,
              earlyCompletedHistory,
            );
            const partiallyCompleted = await readRun();
            assert.equal(partiallyCompleted.execution.status, 'running');
            assert.deepEqual(partiallyCompleted.history, running.history);
            assert.deepEqual(partiallyCompleted.hours, running.hours);
            await finish().expect(201);
            const completed = await readRun();
            assert.equal(completed.execution.status, 'completed');
            const completedEntry = (
              await entryRequest(ownerToken, scope.companyId, 'job').expect(200)
            ).body;
            assert.equal(completedEntry.salesStatus, 'accepted');
            assert.deepEqual(completedEntry.calendar, calendar);
            assert.deepEqual(completedEntry.execution, completed.execution);
            assert.equal(completed.status, 'completed');
            assert.equal(
              completed.hours.clockOutAt,
              completed.execution.endedAt,
            );
            assert.equal(
              completed.hours.hours + earlyCompletedHours.hours,
              completed.execution.totalHours,
            );
            assert.equal(completed.execution.completionNote, 'Finished');
            await get(ownerToken).expect(200, completed.history);
            await jobOptions(ownerToken).expect(200, [
              {
                ...scheduledOption,
                status: 'completed',
                executionStatus: 'completed',
              },
            ]);
            const finishedReadiness = await listCrew(
              'readiness',
              ownerToken,
            ).expect(200);
            assert.equal(finishedReadiness.body[0].readinessState, 'available');
            assert.equal(finishedReadiness.body[0].scheduledJobsCount, 0);
            assert.equal(finishedReadiness.body[0].completedJobsCount, 1);
            assert.equal(
              finishedReadiness.body[0].completedHours,
              completed.hours.hours,
            );
            await listCrew('hours', ownerToken).expect(200, {
              records: [completed.hours, earlyCompletedHours],
              nextCursor: null,
            });
            await finish().expect(409);
            await cancel(ownerToken).expect(409);
            assert.deepEqual(await readRun(), completed);
            const second = {
              ...scheduled.history,
              id: 'z/history + 2',
              jobEntryId: null,
              assignmentId: null,
              linkedHoursEntryId: null,
              scheduledStart: '2099-01-05T10:00:00.000Z',
              scheduledEnd: '2099-01-05T11:00:00.000Z',
            };
            await admin.query(
              `INSERT INTO crm_crew.history
                 (company_id, id, employee_id, hours_worked, status, legacy_record)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [
                scope.companyId,
                second.id,
                second.employeeId,
                second.hoursWorked,
                second.status,
                second,
              ],
            );
            await list(ownerToken)
              .query({ limit: 1 })
              .expect(200, {
                records: [completed.history],
                nextCursor: completed.history.id,
              });
            await list(ownerToken)
              .query({ limit: 1, after: completed.history.id })
              .expect(200, { records: [second], nextCursor: second.id });
            await list(ownerToken)
              .query({ after: second.id })
              .expect(200, {
                records: [earlyCompletedHistory],
                nextCursor: null,
              });
            await list(ownerToken)
              .query({ after: earlyHistory.id })
              .expect(200, { records: [], nextCursor: null });
            const pendingHours = {
              ...scheduled.hours,
              id: 'pending-cancel-hours',
              jobEntryId: null,
              assignmentId: null,
              historyEntryId: second.id,
              workDate: '2099-01-05',
              clockInAt: null,
              clockOutAt: null,
            };
            const keptHours = {
              ...pendingHours,
              id: 'manual-kept',
              source: 'manual',
            };
            for (const row of [pendingHours, keptHours]) {
              await admin.query(
                `INSERT INTO crm_crew.hours
                   (company_id, id, employee_id, history_id, hours, work_date, source, legacy_record)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [
                  scope.companyId,
                  row.id,
                  row.employeeId,
                  row.historyEntryId,
                  row.hours,
                  row.workDate,
                  row.source,
                  row,
                ],
              );
            }
            const pending = { ...second, linkedHoursEntryId: pendingHours.id };
            await admin.query(
              'UPDATE crm_crew.history SET linked_hours_id = $3, legacy_record = $4 WHERE company_id = $1 AND id = $2',
              [scope.companyId, second.id, pendingHours.id, pending],
            );
            const scheduledCrew = await listCrew(
              'readiness',
              ownerToken,
            ).expect(200);
            assert.equal(
              scheduledCrew.body.find(
                ({ employeeId }) => employeeId === second.employeeId,
              ).scheduledJobsCount,
              1,
            );
            const saveHoursRecord = (record) =>
              admin.query(
                'UPDATE crm_crew.hours SET legacy_record = $3 WHERE company_id = $1 AND id = $2',
                [scope.companyId, record.id, record],
              );
            const cancelPending = () =>
              cancel(ownerToken, scope.companyId, second.id);
            const reassign = (
              token,
              companyId = scope.companyId,
              id = second.id,
            ) =>
              crewRequest(
                'post',
                `history/${encodeURIComponent(id)}/reassign`,
                token,
                companyId,
              );
            const newCrew = { employeeId: earlyEmployee.id };
            await reassign().send(newCrew).expect(401);
            await reassign(ownerToken, otherCompanyId)
              .send(newCrew)
              .expect(403);
            await reassign(unknownToken).send(newCrew).expect(403);
            await reassign(ownerToken).send({ employeeId: 42 }).expect(400);
            await reassign(ownerToken)
              .send({ employeeId: 'missing' })
              .expect(404);
            await reassign(ownerToken, scope.companyId, 'history')
              .send(newCrew)
              .expect(409);
            await reassign(ownerToken).send(newCrew).expect(409);
            await admin.query(
              'UPDATE crm_crew.hours SET history_id = NULL, legacy_record = $3 WHERE company_id = $1 AND id = $2',
              [
                scope.companyId,
                keptHours.id,
                { ...keptHours, historyEntryId: null },
              ],
            );
            await reassign(ownerToken)
              .send({ employeeId: second.employeeId })
              .expect(409);
            await saveHoursRecord({ ...pendingHours, clockInAt: archiveDate });
            await reassign(ownerToken).send(newCrew).expect(409);
            await cancelPending().expect(409);
            await saveHoursRecord(pendingHours);
            await admin.query(`
              CREATE TRIGGER reject_test_hours BEFORE UPDATE ON crm_crew.hours
              FOR EACH ROW EXECUTE FUNCTION crm_crew.reject_test_hours();
            `);
            await reassign(ownerToken).send(newCrew).expect(500);
            await get(ownerToken, scope.companyId, second.id).expect(
              200,
              pending,
            );
            await admin.query(
              'DROP TRIGGER reject_test_hours ON crm_crew.hours',
            );
            const moves = await Promise.all([
              reassign(ownerToken).send(newCrew),
              reassign(ownerToken).send(newCrew),
            ]);
            assert.deepEqual(
              moves.map(({ status }) => status).sort(),
              [201, 409],
            );
            const moved = moves.find(({ status }) => status === 201).body;
            assert.equal(moved.employeeId, earlyEmployee.id);
            await get(ownerToken, scope.companyId, second.id).expect(
              200,
              moved,
            );
            const crewLinks = await admin.query(
              `SELECT h.employee_id AS history_employee, w.employee_id AS hours_employee,
                      w.legacy_record AS hours
                 FROM crm_crew.history h
                 JOIN crm_crew.hours w ON (w.company_id, w.id) = (h.company_id, h.linked_hours_id)
                WHERE h.company_id = $1 AND h.id = $2`,
              [scope.companyId, second.id],
            );
            assert.equal(crewLinks.rows[0].history_employee, earlyEmployee.id);
            assert.equal(crewLinks.rows[0].hours_employee, earlyEmployee.id);
            assert.equal(crewLinks.rows[0].hours.employeeId, earlyEmployee.id);
            assert.equal(crewLinks.rows[0].hours.hours, pendingHours.hours);
            const movedBack = await reassign(ownerToken)
              .send({ employeeId: second.employeeId })
              .expect(201);
            await admin.query(
              'UPDATE crm_crew.hours SET history_id = $3, legacy_record = $4 WHERE company_id = $1 AND id = $2',
              [scope.companyId, keptHours.id, second.id, keptHours],
            );
            const hoursAfterMove = (
              await listCrew('hours', ownerToken).expect(200)
            ).body.records.find(({ id }) => id === pendingHours.id);
            await admin.query(`
              CREATE TRIGGER reject_test_hours BEFORE DELETE ON crm_crew.hours
              FOR EACH ROW EXECUTE FUNCTION crm_crew.reject_test_hours();
            `);
            await cancelPending().expect(500);
            await get(ownerToken, scope.companyId, second.id).expect(
              200,
              movedBack.body,
            );
            await listCrew('hours', ownerToken).expect(200, {
              records: [
                completed.hours,
                earlyCompletedHours,
                keptHours,
                hoursAfterMove,
              ],
              nextCursor: null,
            });
            await admin.query(
              'DROP TRIGGER reject_test_hours ON crm_crew.hours',
            );
            const cancellations = await Promise.all([
              cancelPending(),
              cancelPending(),
            ]);
            assert.deepEqual(
              cancellations.map(({ status }) => status).sort(),
              [201, 409],
            );
            const cancelled = cancellations.find(
              ({ status }) => status === 201,
            ).body;
            assert.equal(cancelled.id, pending.id);
            assert.equal(cancelled.status, 'cancelled');
            assert.equal(cancelled.linkedHoursEntryId, null);
            assert.equal(cancelled.scheduledStart, pending.scheduledStart);
            await get(ownerToken, scope.companyId, second.id).expect(
              200,
              cancelled,
            );
            const cancelledRow = await admin.query(
              'SELECT status, linked_hours_id FROM crm_crew.history WHERE company_id = $1 AND id = $2',
              [scope.companyId, second.id],
            );
            assert.deepEqual(cancelledRow.rows, [
              { status: 'cancelled', linked_hours_id: null },
            ]);
            await listCrew('hours', ownerToken).expect(200, {
              records: [completed.hours, earlyCompletedHours, keptHours],
              nextCursor: null,
            });
            const afterCancellation = await listCrew(
              'readiness',
              ownerToken,
            ).expect(200);
            assert.equal(
              afterCancellation.body.find(
                ({ employeeId }) => employeeId === second.employeeId,
              ).scheduledJobsCount,
              0,
            );
            const jobAfterCancellation = await readRun();
            assert.deepEqual(
              jobAfterCancellation.execution,
              completed.execution,
            );
            assert.deepEqual(jobAfterCancellation.history, completed.history);
            assert.deepEqual(jobAfterCancellation.hours, completed.hours);
            await admin.query(
              "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'owner')",
              [otherCompanyId, ownerId],
            );
            await calendarList(otherCompanyId, ownerToken)
              .query(calendarRange)
              .expect(200, []);
            assert.equal(calendarRequests.at(-1)[0], otherCompanyId);
            await entryRequest(ownerToken, otherCompanyId).expect(200, {
              records: [],
              nextCursor: null,
            });
            await entryRequest(ownerToken, otherCompanyId, 'job').expect(404);
            await list(ownerToken, otherCompanyId).expect(200, {
              records: [],
              nextCursor: null,
            });
            await listCrew('readiness', ownerToken, otherCompanyId).expect(
              200,
              [],
            );
            await jobOptions(ownerToken, otherCompanyId).expect(200, []);
            const emptyReport = await lifecycleReport(
              ownerToken,
              otherCompanyId,
            ).expect(200);
            assert.deepEqual(emptyReport.body.perEmployee, []);
            assert.equal(emptyReport.body.totals.totalTracked, 0);
            for (const collection of ['roster', 'hours']) {
              await listCrew(collection, ownerToken, otherCompanyId).expect(
                200,
                {
                  records: [],
                  nextCursor: null,
                },
              );
            }
            assert.equal(
              (await pool.query('SELECT * FROM crm_entries.jobs')).rowCount,
              0,
            );

            const createAssignment = (token, companyId = scope.companyId) =>
              crewRequest(
                'post',
                'assignments/start-next-job',
                token,
                companyId,
              );
            const draft = {
              jobLabel: 'Follow-up route',
              address: '3 Example St',
              scheduledStart: '2099-02-05T10:00:00.000Z',
              scheduledEnd: '2099-02-05T11:30:00.000Z',
              employeeIds: [scheduled.employee.id],
            };
            await createAssignment().send(draft).expect(401);
            await createAssignment(wrongAudienceToken).send(draft).expect(401);
            await createAssignment(unknownToken).send(draft).expect(403);
            await createAssignment(
              ownerToken,
              '00000000-0000-4000-8000-000000000005',
            )
              .send(draft)
              .expect(403);
            await createAssignment(ownerToken, otherCompanyId)
              .send(draft)
              .expect(404);
            await createAssignment(ownerToken)
              .send({ ...draft, employeeIds: [42] })
              .expect(400);
            await createAssignment(ownerToken)
              .send({ ...draft, startImmediately: 'true' })
              .expect(400);
            await createAssignment(ownerToken)
              .send({
                ...draft,
                scheduledEnd: draft.scheduledStart,
              })
              .expect(400);
            const readCrewCounts = async () =>
              (
                await admin.query(
                  `SELECT (SELECT count(*) FROM crm_crew.assignments) AS assignments,
                      (SELECT count(*) FROM crm_crew.history) AS history,
                      (SELECT count(*) FROM crm_crew.hours) AS hours`,
                )
              ).rows[0];
            const beforeCreate = await readCrewCounts();
            await admin.query(`
              CREATE TRIGGER reject_test_hours BEFORE INSERT ON crm_crew.hours
              FOR EACH ROW EXECUTE FUNCTION crm_crew.reject_test_hours();
            `);
            await createAssignment(ownerToken).send(draft).expect(500);
            assert.deepEqual(await readCrewCounts(), beforeCreate);
            await admin.query(
              'DROP TRIGGER reject_test_hours ON crm_crew.hours',
            );
            const creation = await Promise.all([
              createAssignment(ownerToken).send(draft),
              createAssignment(ownerToken).send(draft),
            ]);
            assert.deepEqual(
              creation.map(({ status }) => status).sort(),
              [201, 409],
            );
            const created = creation.find(({ status }) => status === 201).body;
            assert.equal(created.runStartedAt, null);
            assert.equal(created.createdHistory.length, 1);
            assert.equal(created.createdHours.length, 1);
            const [planned] = created.createdHistory;
            const [plannedHours] = created.createdHours;
            assert.equal(planned.linkedHoursEntryId, plannedHours.id);
            assert.equal(plannedHours.historyEntryId, planned.id);
            assert.equal(plannedHours.hours, 1.5);
            await get(ownerToken, scope.companyId, planned.id).expect(
              200,
              planned,
            );
            const links = await admin.query(
              `SELECT a.job_id, h.linked_hours_id, w.history_id
                 FROM crm_crew.assignments a
                 JOIN crm_crew.history h ON (h.company_id, h.assignment_id) = (a.company_id, a.id)
                 JOIN crm_crew.hours w ON (w.company_id, w.id) = (h.company_id, h.linked_hours_id)
                WHERE a.company_id = $1 AND a.id = $2`,
              [scope.companyId, created.assignmentId],
            );
            assert.deepEqual(links.rows, [
              {
                job_id: null,
                linked_hours_id: plannedHours.id,
                history_id: planned.id,
              },
            ]);
            await cancel(ownerToken, scope.companyId, planned.id).expect(201);
            await completeHistory(
              ownerToken,
              scope.companyId,
              planned.id,
            ).expect(409);
            const offline = (
              await createAssignment(ownerToken).send(draft).expect(201)
            ).body;
            const [offlineHistory] = offline.createdHistory;
            const [offlineHours] = offline.createdHours;
            const markComplete = () =>
              completeHistory(ownerToken, scope.companyId, offlineHistory.id);
            const beforeCompletion = (
              await listCrew('roster', ownerToken).expect(200)
            ).body;
            await admin.query(`
              CREATE TRIGGER reject_test_completion BEFORE UPDATE ON crm_crew.history
              FOR EACH ROW EXECUTE FUNCTION crm_crew.reject_test_hours();
            `);
            await markComplete().expect(500);
            await get(ownerToken, scope.companyId, offlineHistory.id).expect(
              200,
              offlineHistory,
            );
            await listCrew('roster', ownerToken).expect(200, beforeCompletion);
            await admin.query(
              'DROP TRIGGER reject_test_completion ON crm_crew.history',
            );
            const completions = await Promise.all([
              markComplete(),
              markComplete(),
            ]);
            assert.deepEqual(
              completions.map(({ status }) => status).sort(),
              [201, 409],
            );
            const offlineCompleted = completions.find(
              ({ status }) => status === 201,
            ).body;
            assert.equal(offlineCompleted.status, 'completed');
            const filteredReport = await lifecycleReport(ownerToken)
              .query({
                from: offlineHistory.scheduledStart,
                to: offlineHistory.scheduledStart,
                employeeIds: ` ${offlineHistory.employeeId}, non-member, `,
              })
              .expect(200);
            const metrics = {
              completedOnTime: 1,
              completedLate: 0,
              scheduledLate: 0,
              continuity: 0,
              totalTracked: 2,
            };
            assert.deepEqual(filteredReport.body.window, {
              from: offlineHistory.scheduledStart,
              to: offlineHistory.scheduledStart,
            });
            assert.deepEqual(filteredReport.body.totals, metrics);
            assert.deepEqual(filteredReport.body.perEmployee, [
              {
                employeeId: offlineHistory.employeeId,
                fullName: scheduled.employee.fullName,
                ...metrics,
              },
            ]);
            assert.equal(offlineCompleted.runStartedAt, null);
            assert.ok(offlineCompleted.runEndedAt);
            assert.equal(
              offlineCompleted.hoursWorked,
              offlineHistory.hoursWorked,
            );
            await get(ownerToken, scope.companyId, offlineHistory.id).expect(
              200,
              offlineCompleted,
            );
            const completionHours = (
              await listCrew('hours', ownerToken).expect(200)
            ).body.records;
            assert.deepEqual(
              completionHours.find(({ id }) => id === offlineHours.id),
              offlineHours,
            );
            const updatedRoster = (
              await listCrew('roster', ownerToken).expect(200)
            ).body.records;
            assert.equal(
              updatedRoster.find(({ id }) => id === offlineCompleted.employeeId)
                .lastActivityAt,
              offlineCompleted.runEndedAt,
            );

            // Reuse the imported client's opportunity data for a separate accepted job.
            const seedAcceptedJob = async (id) => {
              await admin.query(
                `INSERT INTO crm_entries.opportunities
                (company_id, id, client_id, sales_status, created_at, status_changed_at, accepted_at, legacy_entry)
               SELECT company_id, $2, client_id, sales_status, created_at, status_changed_at, accepted_at,
                      legacy_entry || jsonb_build_object('id', $2::text)
                 FROM crm_entries.opportunities WHERE company_id = $1 AND id = 'job'`,
                [scope.companyId, id],
              );
              await admin.query(
                'INSERT INTO crm_entries.jobs (company_id, opportunity_id, calendar) VALUES ($1, $2, $3)',
                [scope.companyId, id, calendar],
              );
            };
            const immediateJobId = 'new-linked-job';
            await seedAcceptedJob(immediateJobId);
            await admin.query(
              `INSERT INTO crm_entries.opportunities
                (company_id, id, client_id, sales_status, created_at, status_changed_at, legacy_entry)
               SELECT company_id, 'open-entry', client_id, 'open', created_at, status_changed_at, legacy_entry || jsonb_build_object('id', 'open-entry')
                 FROM crm_entries.opportunities WHERE company_id = $1 AND id = 'job'`,
              [scope.companyId],
            );
            const firstPage = (
              await entryRequest(ownerToken)
                .query({ limit: 1, salesStatus: 'accepted' })
                .expect(200)
            ).body;
            assert.deepEqual(
              firstPage.records.map(({ id }) => id),
              ['job'],
            );
            assert.equal(firstPage.nextCursor, 'job');
            const lastPage = (
              await entryRequest(ownerToken)
                .query({
                  limit: 1,
                  salesStatus: 'accepted',
                  after: firstPage.nextCursor,
                })
                .expect(200)
            ).body;
            assert.deepEqual(
              lastPage.records.map(({ id }) => id),
              [immediateJobId],
            );
            assert.equal(lastPage.nextCursor, null);
            const openEntries = (
              await entryRequest(ownerToken)
                .query({ salesStatus: 'open' })
                .expect(200)
            ).body;
            assert.deepEqual(
              openEntries.records.map(({ id }) => id),
              ['open-entry'],
            );
            assert.equal(openEntries.records[0].salesStatus, 'open');
            assert.equal(openEntries.records[0].acceptedAt, null);
            assert.equal(openEntries.records[0].calendar, undefined);
            assert.equal(openEntries.records[0].execution, undefined);
            const immediateDraft = {
              ...draft,
              jobEntryId: immediateJobId,
              startImmediately: true,
            };
            const immediate = await createAssignment(ownerToken)
              .send(immediateDraft)
              .expect(201);
            const [activeHistory] = immediate.body.createdHistory;
            const [activeHours] = immediate.body.createdHours;
            assert.equal(activeHistory.jobEntryId, immediateJobId);
            assert.equal(
              activeHistory.runStartedAt,
              immediate.body.runStartedAt,
            );
            assert.equal(activeHours.clockInAt, immediate.body.runStartedAt);
            const activeOptions = await jobOptions(ownerToken).expect(200);
            assert.equal(
              activeOptions.body.find(
                ({ entryId }) => entryId === immediateJobId,
              ).executionStatus,
              'running',
            );
            await createAssignment(ownerToken).send(immediateDraft).expect(409);
            await crewRequest(
              'post',
              `history/${activeHistory.id}/end`,
              ownerToken,
              scope.companyId,
            ).expect(201);
            const finishedOptions = await jobOptions(ownerToken).expect(200);
            assert.equal(
              finishedOptions.body.find(
                ({ entryId }) => entryId === immediateJobId,
              ).executionStatus,
              'completed',
            );

            const profileDraft = {
              firstName: '  Crew  ',
              lastName: 'Profile',
              phone: '(514) 555-0199',
              email: 'profile@example.test',
              role: 'Crew',
              hourlyRate: 24.75,
            };
            const addProfile = (token, companyId = scope.companyId) =>
              crewRequest('post', 'roster', token, companyId);
            const editProfile = (id, companyId = scope.companyId) =>
              crewRequest(
                'patch',
                `roster/${encodeURIComponent(id)}`,
                ownerToken,
                companyId,
              );
            const profileStatus = (id, action) =>
              crewRequest(
                'post',
                `roster/${encodeURIComponent(id)}/${action}`,
                ownerToken,
                scope.companyId,
              );
            await addProfile().send(profileDraft).expect(401);
            await addProfile(unknownToken).send(profileDraft).expect(403);
            await addProfile(ownerToken)
              .send({ ...profileDraft, hourlyRate: '24.75' })
              .expect(400);
            await addProfile(ownerToken)
              .send({ ...profileDraft, phone: 'invalid' })
              .expect(400);
            await admin.query(
              "UPDATE crm_access.memberships SET role = 'employee' WHERE company_id = $1 AND user_id = $2",
              [scope.companyId, ownerId],
            );
            await entryRequest(ownerToken).expect(403);
            await entryRequest(ownerToken, scope.companyId, 'job').expect(403);
            await addProfile(ownerToken).send(profileDraft).expect(403);
            await admin.query(
              "UPDATE crm_access.memberships SET role = 'owner' WHERE company_id = $1 AND user_id = $2",
              [scope.companyId, ownerId],
            );
            const newProfiles = await Promise.all([
              addProfile(ownerToken).send(profileDraft),
              addProfile(ownerToken).send(profileDraft),
            ]);
            assert.deepEqual(
              newProfiles.map(({ status }) => status).sort(),
              [201, 409],
            );
            const profile = newProfiles.find(
              ({ status }) => status === 201,
            ).body;
            assert.equal(profile.fullName, 'Crew Profile');
            assert.equal(profile.hourlyRate, 24.75);
            await editProfile(profile.id)
              .send({ status: 'inactive' })
              .expect(400);
            await editProfile(profile.id, otherCompanyId)
              .send({ hourlyRate: 27.5 })
              .expect(404);
            const updatedProfile = (
              await editProfile(profile.id)
                .send({ hourlyRate: 27.5, notes: 'Training complete' })
                .expect(200)
            ).body;
            assert.deepEqual(updatedProfile, {
              ...profile,
              hourlyRate: 27.5,
              notes: 'Training complete',
            });
            const archivedProfile = { ...updatedProfile, status: 'inactive' };
            await profileStatus(profile.id, 'archive').expect(
              201,
              archivedProfile,
            );
            await profileStatus(profile.id, 'archive').expect(
              201,
              archivedProfile,
            );
            await createAssignment(ownerToken)
              .send({ ...draft, employeeIds: [profile.id] })
              .expect(409);
            const rosterRow = await admin.query(
              'SELECT hourly_rate, status, legacy_record FROM crm_crew.roster WHERE company_id = $1 AND id = $2',
              [scope.companyId, profile.id],
            );
            assert.deepEqual(rosterRow.rows, [
              {
                hourly_rate: '27.5',
                status: 'inactive',
                legacy_record: archivedProfile,
              },
            ]);
            await profileStatus(profile.id, 'restore').expect(
              201,
              updatedProfile,
            );
            await profileStatus(profile.id, 'restore').expect(
              201,
              updatedProfile,
            );
            const profileOptions = await listCrew(
              'readiness',
              ownerToken,
            ).expect(200);
            assert.equal(
              profileOptions.body.find(
                ({ employeeId }) => employeeId === profile.id,
              ).readinessState,
              'available',
            );

            await admin.query(
              'INSERT INTO crm_entries.sources (company_id, source_id, snapshot_sha256) VALUES ($1, $2, $3)',
              [otherCompanyId, 'test-air', 'a'.repeat(64)],
            );
            const otherProfile = (
              await addProfile(ownerToken, otherCompanyId)
                .send(profileDraft)
                .expect(201)
            ).body;
            assert.notEqual(otherProfile.id, profile.id);
            await listCrew('roster', ownerToken, otherCompanyId).expect(200, {
              records: [otherProfile],
              nextCursor: null,
            });

            const logHours = (token, companyId = scope.companyId) =>
              crewRequest('post', 'hours', token, companyId);
            const manualDraft = {
              employeeId: profile.id,
              workDate: '2028-02-29',
              hours: 2.5,
              correctionNote: '  Training shift  ',
            };
            await logHours().send(manualDraft).expect(401);
            await logHours(wrongAudienceToken).send(manualDraft).expect(401);
            await logHours(unknownToken).send(manualDraft).expect(403);
            await logHours(ownerToken, otherCompanyId)
              .send(manualDraft)
              .expect(404);
            await logHours(ownerToken)
              .send({ ...manualDraft, workDate: '2026-02-29' })
              .expect(400);
            await logHours(ownerToken)
              .send({ ...manualDraft, hours: '2.5' })
              .expect(400);
            await logHours(ownerToken)
              .send({ ...manualDraft, hours: 25 })
              .expect(400);
            const beforeManual = await readCrewCounts();
            const manual = (
              await logHours(ownerToken).send(manualDraft).expect(201)
            ).body;
            assert.equal(manual.source, 'manual');
            assert.equal(manual.correctionNote, 'Training shift');
            assert.equal(manual.workDate, manualDraft.workDate);
            assert.equal(manual.hours, manualDraft.hours);
            assert.equal(manual.historyEntryId, null);
            assert.equal(manual.clockInAt, null);
            assert.equal(manual.clockOutAt, null);
            const afterManual = await readCrewCounts();
            assert.equal(afterManual.history, beforeManual.history);
            assert.equal(
              Number(afterManual.hours),
              Number(beforeManual.hours) + 1,
            );

            const manualJobId = 'job-for-manual-hours';
            await seedAcceptedJob(manualJobId);
            const linkedDraft = { ...manualDraft, jobEntryId: manualJobId };
            await logHours(ownerToken)
              .send({ ...linkedDraft, jobEntryId: 'missing-job' })
              .expect(404);
            const beforeLinkedRoster = (
              await listCrew('roster', ownerToken).expect(200)
            ).body;
            await admin.query(`
              CREATE TRIGGER reject_test_hours BEFORE INSERT ON crm_crew.hours
              FOR EACH ROW EXECUTE FUNCTION crm_crew.reject_test_hours();
            `);
            await logHours(ownerToken).send(linkedDraft).expect(500);
            assert.deepEqual(await readCrewCounts(), afterManual);
            await listCrew('roster', ownerToken).expect(
              200,
              beforeLinkedRoster,
            );
            await admin.query(
              'DROP TRIGGER reject_test_hours ON crm_crew.hours',
            );
            const linked = (
              await logHours(ownerToken).send(linkedDraft).expect(201)
            ).body;
            assert.equal(linked.jobEntryId, manualJobId);
            assert.equal(linked.correctionNote, null);
            const linkedHistory = (
              await get(
                ownerToken,
                scope.companyId,
                linked.historyEntryId,
              ).expect(200)
            ).body;
            assert.equal(linkedHistory.status, 'completed');
            assert.equal(linkedHistory.linkedHoursEntryId, linked.id);
            assert.equal(linkedHistory.hoursWorked, linked.hours);
            const hoursPage = (await listCrew('hours', ownerToken).expect(200))
              .body.records;
            assert.deepEqual(
              hoursPage.find(({ id }) => id === linked.id),
              linked,
            );
            assert.deepEqual(
              hoursPage.find(({ id }) => id === manual.id),
              manual,
            );
            const hoursRequest = (
              method,
              token,
              id,
              companyId = scope.companyId,
            ) =>
              crewRequest(
                method,
                `hours/${encodeURIComponent(id)}`,
                token,
                companyId,
              );
            const editHours = (id) => hoursRequest('patch', ownerToken, id);
            const removeHours = (id) => hoursRequest('delete', ownerToken, id);
            await hoursRequest('patch', undefined, manual.id)
              .send({ hours: 3 })
              .expect(401);
            await hoursRequest('delete', unknownToken, manual.id).expect(403);
            await hoursRequest('patch', ownerToken, manual.id, otherCompanyId)
              .send({ hours: 3 })
              .expect(404);
            await hoursRequest(
              'delete',
              ownerToken,
              manual.id,
              otherCompanyId,
            ).expect(404);
            await editHours(manual.id).send({ hours: '3' }).expect(400);
            await editHours(manual.id)
              .send({ employeeId: earlyEmployee.id })
              .expect(400);
            await editHours(completed.hours.id).send({ hours: 3 }).expect(409);
            await removeHours(completed.hours.id).expect(409);
            const editedManual = (
              await editHours(manual.id)
                .send({ hours: 3, correctionNote: 'Adjusted training' })
                .expect(200)
            ).body;
            assert.equal(editedManual.hours, 3);
            assert.equal(editedManual.correctionNote, 'Adjusted training');
            assert.equal(editedManual.historyEntryId, null);
            const updatedLinked = (
              await editHours(linked.id)
                .send({ hours: 4, workDate: '2028-03-01' })
                .expect(200)
            ).body;
            assert.equal(updatedLinked.historyEntryId, linked.historyEntryId);
            assert.equal(updatedLinked.jobEntryId, manualJobId);
            const updatedHistory = (
              await get(
                ownerToken,
                scope.companyId,
                linked.historyEntryId,
              ).expect(200)
            ).body;
            assert.equal(updatedHistory.hoursWorked, 4);
            assert.equal(
              updatedHistory.scheduledStart.slice(0, 10),
              '2028-03-01',
            );
            const historyReference = {
              ...updatedHistory,
              id: 'manual-hours-follow-up',
              linkedHoursEntryId: null,
              continuitySourceHistoryEntryId: updatedHistory.id,
            };
            await admin.query(
              `INSERT INTO crm_crew.history (company_id, id, employee_id, continuity_id, hours_worked, status, legacy_record)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`,
              [
                scope.companyId,
                historyReference.id,
                historyReference.employeeId,
                updatedHistory.id,
                historyReference.hoursWorked,
                historyReference.status,
                historyReference,
              ],
            );
            await removeHours(linked.id).expect(409);
            await get(
              ownerToken,
              scope.companyId,
              linked.historyEntryId,
            ).expect(200, updatedHistory);
            const afterRejectedDelete = (
              await listCrew('hours', ownerToken).expect(200)
            ).body.records;
            assert.deepEqual(
              afterRejectedDelete.find(({ id }) => id === linked.id),
              updatedLinked,
            );
            await admin.query(
              'DELETE FROM crm_crew.history WHERE company_id = $1 AND id = $2',
              [scope.companyId, historyReference.id],
            );
            const unlinked = (
              await editHours(linked.id)
                .send({
                  jobEntryId: null,
                  correctionNote: 'Standalone correction',
                })
                .expect(200)
            ).body;
            assert.equal(unlinked.historyEntryId, null);
            assert.equal(unlinked.jobEntryId, null);
            await get(
              ownerToken,
              scope.companyId,
              linked.historyEntryId,
            ).expect(404);
            const relinked = (
              await editHours(linked.id)
                .send({ jobEntryId: manualJobId })
                .expect(200)
            ).body;
            assert.ok(relinked.historyEntryId);
            const relinkedRows = await admin.query(
              `SELECT w.job_id, w.history_id, h.linked_hours_id
               FROM crm_crew.hours w
               JOIN crm_crew.history h ON (w.company_id, w.history_id) = (h.company_id, h.id)
               WHERE w.company_id = $1 AND w.id = $2`,
              [scope.companyId, linked.id],
            );
            assert.deepEqual(relinkedRows.rows, [
              {
                job_id: manualJobId,
                history_id: relinked.historyEntryId,
                linked_hours_id: linked.id,
              },
            ]);
            await removeHours(linked.id).expect(204);
            await removeHours(linked.id).expect(404);
            await get(
              ownerToken,
              scope.companyId,
              relinked.historyEntryId,
            ).expect(404);
            await removeHours(manual.id).expect(204);
            const afterRemoval = (
              await listCrew('hours', ownerToken).expect(200)
            ).body.records;
            assert.ok(afterRemoval.some(({ id }) => id === completed.hours.id));
            assert.ok(
              afterRemoval.every(
                ({ id }) => id !== linked.id && id !== manual.id,
              ),
            );
            const clock = (token, companyId = scope.companyId) =>
              crewRequest('post', 'hours/clock', token, companyId);
            const clockIn = {
              employeeId: profile.id,
              action: 'clock_in',
              siteLabel: '  Morning shift  ',
            };
            const closeShift = { employeeId: profile.id, action: 'clock_out' };
            await clock().send(clockIn).expect(401);
            await clock(wrongAudienceToken).send(clockIn).expect(401);
            await clock(unknownToken).send(clockIn).expect(403);
            await clock(ownerToken, otherCompanyId).send(clockIn).expect(404);
            await clock(ownerToken)
              .send({ ...clockIn, action: 'pause' })
              .expect(400);
            await clock(ownerToken).send(closeShift).expect(409);
            const beforeClock = await readCrewCounts();
            const rosterBeforeClock = (
              await listCrew('roster', ownerToken).expect(200)
            ).body;
            await admin.query(`
              CREATE TRIGGER reject_test_hours BEFORE INSERT ON crm_crew.hours
              FOR EACH ROW EXECUTE FUNCTION crm_crew.reject_test_hours();
            `);
            await clock(ownerToken).send(clockIn).expect(500);
            assert.deepEqual(await readCrewCounts(), beforeClock);
            await listCrew('roster', ownerToken).expect(200, rosterBeforeClock);
            await admin.query(
              'DROP TRIGGER reject_test_hours ON crm_crew.hours',
            );
            const startsClock = await Promise.all([
              clock(ownerToken).send(clockIn),
              clock(ownerToken).send(clockIn),
            ]);
            assert.deepEqual(
              startsClock.map(({ status }) => status).sort(),
              [201, 409],
            );
            const openClock = startsClock.find(
              ({ status }) => status === 201,
            ).body;
            assert.equal(openClock.source, 'clock');
            assert.equal(openClock.siteLabel, 'Morning shift');
            assert.equal(openClock.hours, 0);
            assert.ok(openClock.clockInAt);
            assert.equal(openClock.clockOutAt, null);
            assert.equal(openClock.workDate, openClock.clockInAt.slice(0, 10));
            await editHours(openClock.id).send({ hours: 3 }).expect(409);
            await removeHours(openClock.id).expect(409);
            await admin.query(
              'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
              [scope.companyId, ownerId],
            );
            await clock(ownerToken).send(closeShift).expect(403);
            await admin.query(
              'UPDATE crm_access.memberships SET revoked_at = NULL WHERE company_id = $1 AND user_id = $2',
              [scope.companyId, ownerId],
            );
            await profileStatus(profile.id, 'archive').expect(201);
            await clock(ownerToken).send(clockIn).expect(400);
            const endsClock = await Promise.all([
              clock(ownerToken).send(closeShift),
              clock(ownerToken).send(closeShift),
            ]);
            assert.deepEqual(
              endsClock.map(({ status }) => status).sort(),
              [201, 409],
            );
            const closedClock = endsClock.find(
              ({ status }) => status === 201,
            ).body;
            assert.equal(closedClock.id, openClock.id);
            assert.equal(closedClock.clockInAt, openClock.clockInAt);
            assert.ok(closedClock.clockOutAt >= openClock.clockInAt);
            assert.equal(closedClock.hours, 0.25);
            const clockHours = (
              await listCrew('hours', ownerToken).expect(200)
            ).body.records.filter(
              ({ source, employeeId }) =>
                source === 'clock' && employeeId === profile.id,
            );
            assert.deepEqual(clockHours, [closedClock]);
            const rosterAfterClock = (
              await listCrew('roster', ownerToken).expect(200)
            ).body.records;
            assert.equal(
              rosterAfterClock.find(({ id }) => id === profile.id)
                .lastActivityAt,
              closedClock.clockOutAt,
            );
            await clock(ownerToken).send(clockIn).expect(400);
            await profileStatus(profile.id, 'restore').expect(201);

            await workflow.test(
              'client directory and history enforce owner access and preserve company data',
              async () => {
                const sharedId = entries.clients[0].id;
                const leadId =
                  sharedId === '0'.repeat(64) ? 'f'.repeat(64) : '0'.repeat(64);
                const read = (token, companyId = scope.companyId, id) => {
                  const path = `/clients/postgres/companies/${companyId}`;
                  const call = request(app.getHttpServer())
                    .get(
                      id === undefined
                        ? path
                        : path + '/' + encodeURIComponent(id),
                    )
                    .set('x-operator-role', 'owner');
                  return token ? call.auth(token, { type: 'bearer' }) : call;
                };
                await read().expect(401);
                await read(
                  wrongAudienceToken,
                  scope.companyId,
                  sharedId,
                ).expect(401);
                await read(unknownToken).expect(403);
                await read(ownerToken, scope.companyId, 'invalid').expect(400);
                await read(ownerToken).query({ after: 'invalid' }).expect(400);
                await read(ownerToken).query({ limit: 101 }).expect(400);
                await read(ownerToken).query('limit=1&limit=2').expect(400);
                await read(ownerToken, otherCompanyId).expect(200, {
                  records: [],
                  total: 0,
                  nextCursor: null,
                });
                await read(ownerToken, otherCompanyId, sharedId).expect(404);

                const email = 'other-client@example.test';
                const contact = {
                  firstName: 'Other',
                  lastName: 'Client',
                  address: '2 Example St %_',
                  phone: '(438) 555-0173',
                  email,
                };
                await admin.query(
                  `INSERT INTO crm_entries.clients (company_id, id, legacy_key, contact)
                 VALUES ($1, $2, $3, $4), ($5, $6, $3, $4)`,
                  [
                    scope.companyId,
                    leadId,
                    email,
                    contact,
                    otherCompanyId,
                    sharedId,
                  ],
                );
                const insertOpportunity = async (
                  companyId,
                  clientId,
                  id,
                  status,
                  form,
                ) => {
                  await admin.query(
                    `INSERT INTO crm_entries.opportunities
                     (company_id, id, client_id, sales_status, created_at, status_changed_at, legacy_entry)
                   VALUES ($1, $2, $3, $4, $5, $5, $6)`,
                    [
                      companyId,
                      id,
                      clientId,
                      status,
                      archiveDate,
                      {
                        id,
                        form: { ...form, jobType: 'Trim', jobValue: '25' },
                        hedges: {},
                        variant: 'warm-lead',
                        clientNameSnapshot: 'Historical Client',
                      },
                    ],
                  );
                };
                await insertOpportunity(
                  scope.companyId,
                  leadId,
                  'lead-note',
                  'open',
                  contact,
                );
                await insertOpportunity(
                  otherCompanyId,
                  sharedId,
                  'other-company-note',
                  'not-proceeding',
                  contact,
                );
                const firstPage = (
                  await read(ownerToken).query({ limit: 1 }).expect(200)
                ).body;
                const nextPage = (
                  await read(ownerToken)
                    .query({ limit: 1, after: firstPage.nextCursor })
                    .expect(200)
                ).body;
                assert.deepEqual(
                  [...firstPage.records, ...nextPage.records].map(
                    ({ clientId }) => clientId,
                  ),
                  [sharedId, leadId].sort(),
                );
                assert.equal(nextPage.nextCursor, null);
                const search = (q) => read(ownerToken).query({ q });
                const searchIds = async (q) =>
                  (await search(q).expect(200)).body.records.map(
                    ({ clientId }) => clientId,
                  );
                const textFields = [
                  ['SYNTHETIC client', sharedId],
                  ['eXample sT %_', leadId],
                  ['%_', leadId],
                  ['438.555.0173', leadId],
                  [' OTHER-CLIENT@EXAMPLE.TEST ', leadId],
                ];
                for (const [term, id] of textFields) {
                  assert.deepEqual(await searchIds(term), [id]);
                }
                assert.deepEqual(await searchIds('missing-contact'), []);
                assert.deepEqual(
                  await searchIds('   '),
                  [sharedId, leadId].sort(),
                );
                await read().query({ q: 'Other' }).expect(401);
                await read(unknownToken).query({ q: 'Other' }).expect(403);
                await read(ownerToken).query('q=one&q=two').expect(400);
                await search('a'.repeat(257)).expect(400);
                await read(ownerToken, otherCompanyId)
                  .query({ q: 'Synthetic' })
                  .expect('Cache-Control', 'no-store')
                  .expect(200, { records: [], total: 0, nextCursor: null });
                const filteredFirst = (
                  await search('client').query({ limit: 1 }).expect(200)
                ).body;
                const filteredSecond = (
                  await search('client')
                    .query({ limit: 1, after: filteredFirst.nextCursor })
                    .expect(200)
                ).body;
                assert.deepEqual(filteredFirst.records, firstPage.records);
                assert.deepEqual(filteredSecond.records, nextPage.records);
                assert.equal(filteredSecond.nextCursor, null);
                const lastMatch = nextPage.records[0];
                const afterNonmatch = (
                  await search(lastMatch.fullName)
                    .query({ limit: 1 })
                    .expect(200)
                ).body;
                assert.deepEqual(afterNonmatch, {
                  records: [lastMatch],
                  total: 1,
                  nextCursor: null,
                });
                const matchContact = (
                  body,
                  token = ownerToken,
                  company = scope.companyId,
                ) => {
                  const call = request(app.getHttpServer())
                    .post(`/clients/postgres/companies/${company}/match`)
                    .set('x-operator-role', 'owner')
                    .send(body);
                  return token ? call.auth(token, { type: 'bearer' }) : call;
                };
                await matchContact({ email }, null).expect(401);
                await matchContact({ email }, unknownToken).expect(403);
                await matchContact({ email: 'invalid' }).expect(400);
                await matchContact({ clientId: leadId }).expect(400);
                await matchContact({}).expect(200, { match: null });
                await matchContact({ phone: contact.phone }).expect(200, {
                  match: null,
                });
                const matchCases = [
                  [{ email: ` ${email.toUpperCase()} ` }, 'email'],
                  [
                    { phone: '438.555.0173', address: contact.address },
                    'phone-address',
                  ],
                  [
                    {
                      phone: contact.phone,
                      firstName: 'other',
                      lastName: 'CLIENT',
                    },
                    'phone-name',
                  ],
                  [
                    {
                      firstName: 'other',
                      lastName: 'client',
                      address: contact.address,
                    },
                    'name-address',
                  ],
                  [contact, 'email'],
                ];
                for (const [input, reason] of matchCases) {
                  const {
                    body: { match },
                  } = await matchContact(input).expect(200);
                  assert.equal(match.client.clientId, leadId);
                  assert.equal(match.client.jobsCount, 1);
                  assert.equal(match.matchedBy, reason);
                  assert.ok(match.descriptor);
                }
                await matchContact({
                  firstName: 'Someone',
                  lastName: contact.lastName,
                  phone: contact.phone,
                  address: contact.address,
                }).expect(200, { match: null });
                await matchContact({ ...contact, email: clientEmail }).expect(
                  409,
                );
                await matchContact(
                  { email: clientEmail },
                  ownerToken,
                  otherCompanyId,
                ).expect(200, { match: null });
                const otherMatch = (
                  await matchContact(
                    { email },
                    ownerToken,
                    otherCompanyId,
                  ).expect(200)
                ).body.match;
                assert.equal(otherMatch.client.clientId, sharedId);
                const lead = [...firstPage.records, ...nextPage.records].find(
                  ({ clientId }) => clientId === leadId,
                );
                assert.equal(lead.relationshipStatus, 'lead');
                assert.equal(lead.openOpportunityCount, 1);
                assert.equal(lead.lastJobDate, archiveDate);
                assert.equal(lead.nextJobDate, null);

                const sameId = (
                  await read(ownerToken, otherCompanyId, sharedId).expect(200)
                ).body;
                assert.equal(sameId.email, email);
                assert.equal(sameId.relationshipStatus, 'inactive');
                assert.equal(sameId.jobsCount, 1);
                assert.deepEqual(
                  sameId.history.map(({ entryId }) => entryId),
                  ['other-company-note'],
                );
                assert.match(
                  sameId.history[0].displayLabel,
                  /Historical Client/,
                );
                await read(ownerToken, otherCompanyId, leadId).expect(404);
                await read(ownerToken, scope.companyId, sharedId)
                  .query({ after: 'lead-note' })
                  .expect(400);
                await read(ownerToken, scope.companyId, sharedId)
                  .query({ after: 'other-company-note' })
                  .expect(400);

                const current = (
                  await read(ownerToken, scope.companyId, sharedId).expect(200)
                ).body;
                assert.equal(current.email, clientEmail);
                assert.equal(current.relationshipStatus, 'customer');
                assert.equal(current.jobsCount, current.history.length);
                assert.equal(current.openOpportunityCount, 1);
                assert.ok(current.acceptedOpportunityCount >= 1);
                assert.deepEqual(
                  current.history.find(({ entryId }) => entryId === 'job')
                    .execution,
                  completedEntry.execution,
                );
                const pagedIds = [];
                let after;
                do {
                  const page = (
                    await read(ownerToken, scope.companyId, sharedId)
                      .query(after ? { limit: 1, after } : { limit: 1 })
                      .expect(200)
                  ).body;
                  assert.equal(page.jobsCount, current.jobsCount);
                  pagedIds.push(...page.history.map(({ entryId }) => entryId));
                  after = page.nextCursor;
                  assert.ok(pagedIds.length <= current.jobsCount);
                } while (after);
                assert.deepEqual(
                  pagedIds,
                  current.history.map(({ entryId }) => entryId),
                );

                const importedContact = entries.clients[0].contact;
                await insertOpportunity(
                  scope.companyId,
                  sharedId,
                  'unscheduled-client-job',
                  'accepted',
                  importedContact,
                );
                await insertOpportunity(
                  scope.companyId,
                  sharedId,
                  'future-client-job',
                  'accepted',
                  importedContact,
                );
                const futureCalendar = {
                  start: '2099-01-01T10:00:00-05:00',
                  end: '2099-01-01T11:00:00-05:00',
                  eventId: 'fixture-future-event',
                };
                await admin.query(
                  'INSERT INTO crm_entries.jobs (company_id, opportunity_id, calendar) VALUES ($1, $2, $3), ($1, $4, NULL)',
                  [
                    scope.companyId,
                    'future-client-job',
                    futureCalendar,
                    'unscheduled-client-job',
                  ],
                );
                const upcoming = (
                  await read(ownerToken, scope.companyId, sharedId)
                    .query({ limit: 1 })
                    .expect(200)
                ).body;
                assert.equal(upcoming.nextJobDate, '2099-01-01T15:00:00.000Z');
                assert.equal(upcoming.lastJobDate, current.lastJobDate);
                assert.equal(
                  upcoming.lastCalendarEventId,
                  'fixture-future-event',
                );
                assert.equal(
                  upcoming.toScheduleCount,
                  current.toScheduleCount + 1,
                );
                assert.equal(
                  upcoming.acceptedOpportunityCount,
                  current.acceptedOpportunityCount + 2,
                );
                assert.equal(upcoming.jobsCount, current.jobsCount + 2);
                assert.equal(upcoming.history[0].entryId, 'future-client-job');
                assert.deepEqual(upcoming.history[0].calendar, futureCalendar);

                const runtime = await pool.connect();
                try {
                  await runtime.query('BEGIN');
                  await runtime.query('SET LOCAL ROLE ecogrand_runtime');
                  await runtime.query(
                    `SELECT set_config('crm.company_id', $1, true),
                          set_config('crm.identity_issuer', $2, true),
                          set_config('crm.identity_subject', $3, true)`,
                    [scope.companyId, scope.issuer, scope.subject],
                  );
                  const visible = await runtime.query(
                    'SELECT company_id FROM crm_entries.clients',
                  );
                  assert.deepEqual(visible.rows, [
                    { company_id: scope.companyId },
                    { company_id: scope.companyId },
                  ]);
                  await assert.rejects(
                    runtime.query(
                      "UPDATE crm_entries.clients SET legacy_key = 'rewritten'",
                    ),
                    { code: '42501' },
                  );
                } finally {
                  await runtime.query('ROLLBACK');
                  runtime.release();
                }

                await admin.query(
                  "UPDATE crm_access.memberships SET role = 'employee' WHERE company_id = $1 AND user_id = $2",
                  [otherCompanyId, ownerId],
                );
                await read(ownerToken, otherCompanyId, sharedId).expect(403);
                await matchContact(
                  { email },
                  ownerToken,
                  otherCompanyId,
                ).expect(403);
                await admin.query(
                  'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
                  [scope.companyId, ownerId],
                );
                await read(ownerToken).expect(403);
                await matchContact({ email }).expect(403);
                await read(ownerToken, scope.companyId, sharedId).expect(403);
              },
            );
            await workflow.test(
              'opportunity creation, sales changes and booking cancellation are scoped and retryable',
              () =>
                verifyOpportunityCreation({
                  app,
                  admin,
                  scope,
                  ownerId,
                  ownerToken,
                  unknownToken,
                  wrongAudienceToken,
                  otherCompanyId,
                  importedClient: entries.clients[0],
                  calendarVerifications,
                  calendarRequests,
                  calendarFixture,
                  issueToken,
                  pool,
                }),
            );
            await workflow.test('scoped chat writes, replay, limits and held history', () =>
              require('./verify-postgres-chat-writes.cjs').verifyChatWrites({pool,admin,scope,otherCompanyId,app,ownerToken}),
            );
            await workflow.test('client filters preserve totals, pagination and company scope',async()=>{
              await require('./verify-client-filters.cjs').verifyClientFilters({app,scope,ownerToken,unknownToken,otherCompanyId});
            });
            if (process.env.ECOGRAND_PG_BROWSER_BOOKING === '1') {
              await workflow.test(
                'Client Book quota fallback, Calendar, crew restart, Chats and held campaigns',
                async (test) => {
                  const {
                    verifyBrowserBooking,
                  } = require('./verify-browser-booking.cjs');
                  await verifyBrowserBooking({
                    pool,
                    ownerId,
                    PostgresCommunicationsModule,
                    test,
                    admin,
                    scope,
                    otherCompanyId,
                    databaseUrl,
                    ownerToken,
                    Test,
                    PostgresEntriesModule,
                    SYNTHETIC_POSTGRES_POOL,
                    EntraTokenVerifier,
                    verifyAuthorization: (header) =>
                      verifyAccessToken(
                        extractBearerToken(header),
                        { issuer: scope.issuer },
                        audience,
                        async () => publicKey,
                      ),
                  });
                },
              );
            }
            await workflow.test('finance contracts serialize payments, preserve corrections and restore', async () => {
              const source = new URL(url);
              source.pathname = '/' + name;
              await require('./verify-finance-contracts.cjs').verifyFinanceContracts({
                app, admin, pool, scope, otherCompanyId, ownerToken, unknownToken,
                control, source, runtimeUrl: databaseUrl.href, restoreBin,
              });
            });
            await workflow.test('inventory register enforces company scope, revisions and history', async () => {
              const source = new URL(url); source.pathname = '/' + name;
              await require('./verify-inventory.cjs').verifyInventory({
                app,admin,pool,scope,otherCompanyId,ownerToken,unknownToken,control,source,runtimeUrl:databaseUrl.href,restoreBin,
              });
            });
            if (process.env.ECOGRAND_PG_BROWSER_BOOKING === '1') {
              await workflow.test('finance browser writes through the scoped API and PostgreSQL', async () => {
                await require('./verify-browser-finance.cjs').verifyBrowserFinance({
                  Test, EntraTokenVerifier, SYNTHETIC_POSTGRES_POOL, databaseUrl, ownerToken, scope, admin,
                  verifyAuthorization: (header) => verifyAccessToken(extractBearerToken(header), {issuer: scope.issuer}, audience, async () => publicKey),
                });
              });
            }
            await workflow.test('supplier bills reconcile payments, provider invoices and restore', async () => {
              const source = new URL(url); source.pathname = '/' + name;
              await require('./verify-finance-expenses.cjs').verifyFinanceExpenses({app,admin,pool,scope,otherCompanyId,ownerToken,unknownToken,control,source,runtimeUrl:databaseUrl.href,restoreBin});
            });
            await workflow.test('cash accounts reconcile transfers, split tenders and counts', async () => {
              const source=new URL(url);source.pathname='/'+name;
              await require('./verify-finance-cash.cjs').verifyFinanceCash({app,pool,scope,otherCompanyId,ownerToken,unknownToken,control,source,runtimeUrl:databaseUrl.href,restoreBin});
            });
            await workflow.test('stock movements serialize, reconcile and restore',async()=>{
              const source=new URL(url);source.pathname='/'+name;
              await require('./verify-stock.cjs').verifyStock({app,pool,scope,otherCompanyId,ownerToken,unknownToken,control,source,runtimeUrl:databaseUrl.href,restoreBin});
            });
            await workflow.test('equipment work, linked costs, sales and corrections restore',async()=>{
              const source=new URL(url);source.pathname='/'+name;
              await require('./verify-equipment-lifecycle.cjs').verifyEquipmentLifecycle({app,pool,scope,otherCompanyId,ownerToken,unknownToken,control,source,runtimeUrl:databaseUrl.href,restoreBin});
            });
            await workflow.test('company dashboard derives scoped work and stock counts',async()=>{
              await require('./verify-dashboard.cjs').verifyDashboard({app,scope,ownerToken,unknownToken});
            });
            await workflow.test('dashboard retention dates, settings and pages enforce scope', async () => {
              await require('./verify-retention-dashboard.cjs').verifyRetentionDashboard({app,admin,scope,ownerId,otherCompanyId,ownerToken,unknownToken});
            });
            await workflow.test('retention metrics reconcile unique clients and booking sources', async () => {
              await require('./verify-retention-metrics.cjs').verifyRetentionMetrics({app,admin,scope,ownerId,otherCompanyId,ownerToken,unknownToken});
            });
            await workflow.test('follow-up queue preserves scoped history and retries',async()=>{
              await require('./verify-follow-ups.cjs').verifyFollowUps({app,pool,scope,otherCompanyId,ownerToken,unknownToken});
            });
            await workflow.test('customer relationships preserve corrections and company scope',async()=>{
              await require('./verify-customer-relationships.cjs').verifyCustomerRelationships({app,scope,otherCompanyId,ownerToken,unknownToken});
            });
            await workflow.test('retention preferences, reminders and seasons enforce scope',async()=>{
              await require('./verify-retention.cjs').verifyRetention({app,scope,otherCompanyId,ownerToken,unknownToken});
            });
            await workflow.test('CRM workflow survives restart and logical restore', async () => {
              const source = new URL(url);
              source.pathname = '/' + name;
              await require('./verify-crm-recovery.cjs').verifyCrmRecovery({
                app, admin, control, source, runtimeUrl: databaseUrl.href, restoreBin,
                scope, ownerId, otherCompanyId, ownerToken, unknownToken, Test,
                EntraTokenVerifier, SYNTHETIC_POSTGRES_POOL,
                verifyAuthorization: header => verifyAccessToken(extractBearerToken(header), { issuer: scope.issuer }, audience, async () => publicKey),
              });
            });
            await workflow.test('seasonal callbacks preserve scoped outcomes',async()=>{
              await require('./verify-callback-rounds.cjs').verifyCallbackRounds({app,admin,scope,otherCompanyId,ownerToken,unknownToken});
            });
            await workflow.test('callback work links and cancels scoped bookings', async () => {
              await require('./verify-callback-work.cjs').verifyCallbackWork({app,admin,scope,otherCompanyId,ownerToken,unknownToken});
            });
            await workflow.test('bulk and recurring reminders enforce scope and revisions', async () => {
              await require('./verify-reminder-series.cjs').verifyReminderSeries({app,admin,scope,ownerId,otherCompanyId,ownerToken,unknownToken});
            });
            if(process.env.ECOGRAND_PG_BROWSER_BOOKING==='1') {
              await workflow.test('retention browser uses scoped PostgreSQL',async()=>{
                await require('./verify-browser-retention.cjs').verifyBrowserRetention({Test,EntraTokenVerifier,SYNTHETIC_POSTGRES_POOL,databaseUrl,ownerToken,scope,admin,verifyAuthorization:header=>verifyAccessToken(extractBearerToken(header),{issuer:scope.issuer},audience,async()=>publicKey)});
              });
            }
            await workflow.test('production routes, RLS, revocation and pooled connections isolate companies',async()=>{
              const source = new URL(url);
              source.pathname = '/' + name;
              await require('./verify-company-isolation.cjs').verifyCompanyIsolation({
                admin,scope,ownerId,otherCompanyId,ownerToken,unknownToken,runtimeUrl:databaseUrl.href,
                applicantToken: process.env.ECOGRAND_PG_BROWSER_BOOKING === '1' ? await issueToken('qa-access-applicant') : null,
                restore: restoreBin ? { control, source, bin: restoreBin } : null,
                verifyAuthorization:header=>verifyAccessToken(extractBearerToken(header),{issuer:scope.issuer},audience,async()=>publicKey)
              });
            });
          } finally {
            if (app) await app.close();
            else await pool.end();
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

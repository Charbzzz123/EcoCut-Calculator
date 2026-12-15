const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, rmdirSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const {
  compareReconciliation,
} = require('./verify-postgres-reconciliation.cjs');

function fixture() {
  return {
    companyId: 'a0000000-0000-4000-8000-000000000001',
    addresses: {
      accounts: 1,
      counterRows: 1,
      counterFingerprint: 'a'.repeat(64),
      importedAccounts: 1,
      importedCounterRows: 1,
    },
    entries: {
      jobsWithExecution: 0,
      executionFingerprint:
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      clients: 1,
      clientDirectoryFingerprint: 'f'.repeat(64),
      opportunities: 1,
      openOpportunities: 0,
      acceptedOpportunities: 1,
      acceptedQuoteCents: '12550',
      acceptedQuotesNeedingReview: 0,
      notProceedingOpportunities: 0,
      opportunityFingerprint: '1'.repeat(64),
      jobs: 1,
      bookedJobs: 0,
      bookingFingerprint:
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      importRecorded: true,
    },
    crew: {
      roster: 1,
      activeRoster: 1,
      inactiveRoster: 0,
      rosterFingerprint: 'd'.repeat(64),
      history: 1,
      scheduledHistory: 1,
      completedHistory: 0,
      cancelledHistory: 0,
      assignments: 1,
      assignmentFingerprint: 'a'.repeat(64),
      historyFingerprint: 'e'.repeat(64),
      hourEntries: 1,
      totalHours: '1.25',
      hoursFingerprint: 'c'.repeat(64),
      importRecorded: true,
    },
    communications: {
      conversations: 1,
      messages: 1,
      chatRoutingFingerprint: '5'.repeat(64),
      importedReadMarkers: 1,
      importedReadMarkerFingerprint: '6'.repeat(64),
      runtimeReadMarkers: 0,
      importedSyncCursors: 1,
      importedWebhookEvents: 1,
      chatSyncFingerprint: '7'.repeat(64),
      importedQuoContacts: 1,
      importedQuoPhoneLookups: 1,
      quoContactIndexFingerprint: '8'.repeat(64),
      importedClientLinks: 1,
      importedClientLinkFingerprint: 'b'.repeat(64),
      runtimeClientLinks: 0,
      importedSuppressions: 1,
      importedSuppressionFingerprint: '2'.repeat(64),
      runtimeSuppressions: 0,
      heldDispatches: 1,
      importedBroadcastCampaigns: 1,
      importedBroadcastAuditRecords: 1,
      importedBroadcastDeliveryEvents: 1,
      broadcastHistoryFingerprint: '9'.repeat(64),
      quoUsageMonths: 1,
      quoUsageFingerprint: '4'.repeat(64),
      heldDispatchFingerprint: '3'.repeat(64),
      importRecorded: true,
    },
  };
}

test('compares exact decimals without floating-point conversion', () => {
  const expected = fixture();
  const actual = fixture();
  actual.companyId = actual.companyId.toUpperCase();
  actual.crew.totalHours = '001.25000';
  assert.deepEqual(compareReconciliation(expected, actual), {
    status: 'matched',
    differences: [],
  });
  actual.crew.totalHours = '1.250000000000000000001';
  actual.entries.importRecorded = false;
  actual.communications.heldDispatches = 0;
  assert.deepEqual(compareReconciliation(expected, actual), {
    status: 'mismatch',
    differences: [
      'entries.importRecorded',
      'crew.totalHours',
      'communications.heldDispatches',
    ],
  });
  actual.companyId = 'a0000000-0000-4000-8000-000000000002';
  assert.deepEqual(compareReconciliation(expected, actual), {
    status: 'mismatch',
    differences: ['companyId'],
  });
});

test('rejects missing, unexpected and incorrectly typed fields', () => {
  const invalidCases = [
    [(x) => delete x.crew.totalHours, /actual.crew.totalHours/],
    [
      (x) => {
        x.crew.totalHours = '1.25e0';
      },
      /actual.crew.totalHours/,
    ],
    [
      (x) => {
        x.crew.totalHours = 1.25;
      },
      /actual.crew.totalHours/,
    ],
    [
      (x) => {
        x.crew.hourEntries = Number.MAX_SAFE_INTEGER + 1;
      },
      /actual.crew.hourEntries/,
    ],
    [
      (x) => {
        x.addresses.accounts = -1;
      },
      /actual.addresses.accounts/,
    ],
    [
      (x) => {
        x.entries.importRecorded = 'false';
      },
      /actual.entries.importRecorded/,
    ],
    [
      (x) => {
        x.communications.recipients = [];
      },
      /Unexpected fields at actual.communications/,
    ],
  ];
  for (const [mutate, message] of invalidCases) {
    const actual = fixture();
    mutate(actual);
    assert.throws(() => compareReconciliation(fixture(), actual), message);
  }
});

test('CLI distinguishes match, mismatch and invalid input without printing data values', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ecogrand-reconciliation-'));
  const expected = join(dir, 'expected.json');
  const actual = join(dir, 'actual.json');
  t.after(() => {
    rmSync(expected, { force: true });
    rmSync(actual, { force: true });
    rmdirSync(dir);
  });
  const cli = join(__dirname, 'verify-postgres-reconciliation.cjs');
  const run = () =>
    spawnSync(process.execPath, [cli, expected, actual], { encoding: 'utf8' });
  writeFileSync(expected, JSON.stringify(fixture()));
  writeFileSync(actual, '\uFEFF' + JSON.stringify(fixture()));
  const matched = run();
  assert.equal(matched.status, 0);
  assert.deepEqual(JSON.parse(matched.stdout), {
    status: 'matched',
    differences: [],
  });

  const modified = fixture();
  modified.entries.jobs = 3;
  writeFileSync(actual, JSON.stringify(modified));
  const mismatch = run();
  assert.equal(mismatch.status, 1);
  assert.deepEqual(JSON.parse(mismatch.stdout), {
    status: 'mismatch',
    differences: ['entries.jobs'],
  });
  writeFileSync(actual, 'synthetic value that must stay private');
  const invalid = run();
  assert.equal(invalid.status, 2);
  assert.equal(JSON.parse(invalid.stderr).status, 'invalid');
  assert.doesNotMatch(invalid.stderr, /stay private/);
});

const { readFileSync } = require('node:fs');

const fields = {
  companyId: 'uuid',
  addresses: {
    accounts: 'count',
    counterRows: 'count',
    counterFingerprint: 'sha256',
    importedAccounts: 'count',
    importedCounterRows: 'count',
  },
  entries: {
    clients: 'count',
    clientDirectoryFingerprint: 'sha256',
    opportunities: 'count',
    openOpportunities: 'count',
    acceptedOpportunities: 'count',
    acceptedQuoteCents: 'cents',
    acceptedQuotesNeedingReview: 'count',
    notProceedingOpportunities: 'count',
    opportunityFingerprint: 'sha256',
    jobs: 'count',
    bookedJobs: 'count',
    bookingFingerprint: 'sha256',
    jobsWithExecution: 'count',
    executionFingerprint: 'sha256',
    importRecorded: 'boolean',
  },
  crew: {
    roster: 'count',
    activeRoster: 'count',
    inactiveRoster: 'count',
    rosterFingerprint: 'sha256',
    history: 'count',
    scheduledHistory: 'count',
    completedHistory: 'count',
    cancelledHistory: 'count',
    historyFingerprint: 'sha256',
    assignments: 'count',
    assignmentFingerprint: 'sha256',
    hourEntries: 'count',
    totalHours: 'decimal',
    hoursFingerprint: 'sha256',
    importRecorded: 'boolean',
  },
  communications: {
    conversations: 'count',
    messages: 'count',
    chatRoutingFingerprint: 'sha256',
    importedReadMarkers: 'count',
    importedReadMarkerFingerprint: 'sha256',
    runtimeReadMarkers: 'count',
    importedSyncCursors: 'count',
    importedWebhookEvents: 'count',
    chatSyncFingerprint: 'sha256',
    importedQuoContacts: 'count',
    importedQuoPhoneLookups: 'count',
    quoContactIndexFingerprint: 'sha256',
    importedClientLinks: 'count',
    importedClientLinkFingerprint: 'sha256',
    runtimeClientLinks: 'count',
    importedSuppressions: 'count',
    importedSuppressionFingerprint: 'sha256',
    runtimeSuppressions: 'count',
    heldDispatches: 'count',
    heldDispatchFingerprint: 'sha256',
    importedBroadcastCampaigns: 'count',
    importedBroadcastAuditRecords: 'count',
    importedBroadcastDeliveryEvents: 'count',
    broadcastHistoryFingerprint: 'sha256',
    quoUsageMonths: 'count',
    quoUsageFingerprint: 'sha256',
    importRecorded: 'boolean',
  },
};

function normalize(value, schema, path) {
  if (typeof schema === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`Expected an object at ${path}.`);
    }
    if (Object.keys(value).some((key) => !Object.hasOwn(schema, key))) {
      throw new Error(`Unexpected fields at ${path}.`);
    }
    return Object.fromEntries(
      Object.entries(schema).map(([key, type]) => [
        key,
        normalize(
          Object.hasOwn(value, key) ? value[key] : undefined,
          type,
          `${path}.${key}`,
        ),
      ]),
    );
  }

  switch (schema) {
    case 'uuid':
      if (
        typeof value === 'string' &&
        value.length === 36 &&
        /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
      )
        return value.toLowerCase();
      break;
    case 'count':
      if (Number.isSafeInteger(value) && value >= 0) return value;
      break;
    case 'sha256':
      if (
        typeof value === 'string' &&
        value.length === 64 &&
        /^[a-f0-9]+$/.test(value)
      )
        return value;
      break;
    case 'cents':
      if (
        typeof value === 'string' &&
        /^(0|[1-9][0-9]*)$/.test(value) &&
        value.trim() === value
      )
        return value;
      break;
    case 'boolean':
      if (typeof value === 'boolean') return value;
      break;
    case 'decimal':
      if (
        typeof value === 'string' &&
        /^[0-9]+(?:\.[0-9]+)?$/.test(value) &&
        value.trim() === value
      ) {
        const [whole, fraction = ''] = value.split('.');
        const integer = whole.replace(/^0+(?=[0-9])/, '');
        const digits = fraction.replace(/0+$/, '');
        return digits ? `${integer}.${digits}` : integer;
      }
      break;
  }
  throw new Error(`Invalid or missing value at ${path}.`);
}

function compareReconciliation(expected, actual) {
  const baseline = normalize(expected, fields, 'expected');
  const snapshot = normalize(actual, fields, 'actual');
  if (baseline.companyId !== snapshot.companyId) {
    return { status: 'mismatch', differences: ['companyId'] };
  }

  const differences = [];
  for (const [section, values] of Object.entries(baseline)) {
    if (section === 'companyId') continue;
    for (const [key, value] of Object.entries(values)) {
      if (value !== snapshot[section][key])
        differences.push(`${section}.${key}`);
    }
  }
  return { status: differences.length ? 'mismatch' : 'matched', differences };
}

function readSummary(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`Could not read ${label} as a JSON file.`);
  }
}

if (require.main === module) {
  const [expectedPath, actualPath] = process.argv.slice(2);
  try {
    if (process.argv.length !== 4 || !expectedPath || !actualPath) {
      throw new Error(
        'Usage: node scripts/verify-postgres-reconciliation.cjs <expected.json> <actual.json>',
      );
    }
    const result = compareReconciliation(
      readSummary(expectedPath, 'expected'),
      readSummary(actualPath, 'actual'),
    );
    process.stdout.write(JSON.stringify(result) + '\n');
    process.exitCode = result.status === 'matched' ? 0 : 1;
  } catch (error) {
    process.stderr.write(
      JSON.stringify({ status: 'invalid', message: error.message }) + '\n',
    );
    process.exitCode = 2;
  }
}

module.exports = { compareReconciliation };

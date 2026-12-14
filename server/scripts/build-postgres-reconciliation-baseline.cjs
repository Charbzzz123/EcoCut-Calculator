const { createHash } = require('node:crypto');
const { writeFileSync } = require('node:fs');
const { parseArgs } = require('node:util');
const { readAddressSnapshot } = require('./import-address-usage.cjs');
const { readEntriesSnapshot } = require('./entries-snapshot.cjs');
const { readCrewSnapshot } = require('./crew-snapshot.cjs');
const { readCommunicationsSnapshot } = require('./communications-snapshot.cjs');

function sumDecimals(values) {
  // Match the decimal representation the importer sends to PostgreSQL.
  // SQLite snapshot readers already validate that these are finite and nonnegative.
  let units = 0n;
  let scale = 0;
  for (const value of values) {
    const [mantissa, exponent = '0'] = String(value).split('e');
    const [integer, fraction = ''] = mantissa.split('.');
    const places = fraction.length - Number(exponent);
    const nextScale = Math.max(scale, places);
    units =
      units * 10n ** BigInt(nextScale - scale) +
      BigInt(integer + fraction) * 10n ** BigInt(nextScale - places);
    scale = nextScale;
  }
  if (scale === 0) return units.toString();
  const decimal = units.toString().padStart(scale + 1, '0');
  const fraction = decimal.slice(-scale).replace(/0+$/, '');
  const integer = decimal.slice(0, -scale);
  return fraction ? integer + '.' + fraction : integer;
}

function sumHours(rows) {
  return sumDecimals(rows.map(({ hours }) => hours));
}

function acceptedQuoteTotals(opportunities) {
  let cents = 0n;
  let needsReview = 0;
  for (const opportunity of opportunities) {
    if (opportunity.sales_status !== 'accepted') continue;
    const raw = opportunity.legacy_entry.form.jobValue;
    const value = typeof raw === 'string' ? raw.replace(/^ +| +$/g, '') : '';
    const match = /^[$]?([0-9]{1,18})(?:[.]([0-9]{1,2}))?$/.exec(value);
    if (!match || match[0] !== value) {
      needsReview += 1;
      continue;
    }
    const [, whole, fraction = ''] = match;
    cents += BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  }
  return {
    acceptedQuoteCents: cents.toString(),
    acceptedQuotesNeedingReview: needsReview,
  };
}

// Hex encoding keeps separators unambiguous and distinguishes missing fields from empty strings.
function encodeRows(rows) {
  return rows
    .map((fields) =>
      fields
        .map((value) =>
          value == null ? '-' : Buffer.from(value, 'utf8').toString('hex'),
        )
        .join(':'),
    )
    .join('\n');
}

function fingerprintRows(rows) {
  return createHash('sha256').update(encodeRows(rows)).digest('hex');
}

function summarizeBookings(jobs) {
  const booked = jobs
    .filter((job) => job.calendar !== null)
    .map(({ opportunity_id, calendar }) => ({
      id: Buffer.from(opportunity_id, 'utf8'),
      fields: [
        opportunity_id,
        calendar.start,
        calendar.end,
        calendar.timeZone,
        calendar.eventId,
      ],
    }))
    .sort((left, right) => Buffer.compare(left.id, right.id));
  return {
    bookedJobs: booked.length,
    bookingFingerprint: fingerprintRows(booked.map(({ fields }) => fields)),
  };
}

function orderById(rows) {
  return rows
    .map((row) => ({ key: Buffer.from(row.id, 'utf8'), row }))
    .sort((left, right) => Buffer.compare(left.key, right.key))
    .map(({ row }) => row);
}

function summarizeJobExecution(jobs) {
  const executed = jobs
    .filter(({ execution }) => execution !== null)
    .map(({ opportunity_id, execution }) => ({
      id: opportunity_id,
      execution,
    }));
  return {
    jobsWithExecution: executed.length,
    executionFingerprint: fingerprintRows(
      orderById(executed).map(({ id, execution }) => [
        id,
        execution.status,
        execution.startedAt,
        execution.endedAt,
        typeof execution.completedByRole === 'string'
          ? execution.completedByRole
          : null,
        sumDecimals([execution.totalHours]),
        encodeRows(
          execution.crew.map(({ employeeId, hoursWorked }) => [
            employeeId,
            sumDecimals([hoursWorked]),
          ]),
        ),
      ]),
    ),
  };
}

function opportunityFingerprint(rows) {
  // The verified archive has millisecond timestamps. PostgreSQL keeps any
  // finer precision written after import, so compare both in microseconds.
  const epochMicroseconds = (date) =>
    date == null ? null : (BigInt(Date.parse(date)) * 1000n).toString();
  return fingerprintRows(
    orderById(rows).map((row) => [
      row.id,
      row.client_id,
      row.sales_status,
      epochMicroseconds(row.created_at),
      epochMicroseconds(row.status_changed_at),
      epochMicroseconds(row.accepted_at),
      row.legacy_entry.form.jobValue,
    ]),
  );
}

function chatRoutingFingerprint(records) {
  const rows = ['conversation', 'message'].flatMap((kind) =>
    orderById(
      records
        .filter((record) => record.kind === kind)
        .map(({ legacy_key: id, payload }) => ({ id, payload })),
    ).map(({ id, payload }) => {
      const target =
        kind === 'conversation'
          ? payload.payload.contactId
          : payload.conversation_id;
      return [kind, id, typeof target === 'string' ? target : null];
    }),
  );
  return fingerprintRows(rows);
}

function summarizeChatSync(records) {
  const cursors = records.filter(({ kind }) => kind === 'cursor');
  const webhookEvents = records.filter(({ kind }) => kind === 'webhook_event');
  const rows = [cursors, webhookEvents].flatMap((group) =>
    orderById(
      group.map(({ kind, legacy_key: id, payload }) => ({ kind, id, payload })),
    ).map(({ kind, id, payload }) => [
      kind,
      id,
      kind === 'cursor' && typeof payload.cursor_value === 'string'
        ? payload.cursor_value
        : null,
    ]),
  );
  return {
    importedSyncCursors: cursors.length,
    importedWebhookEvents: webhookEvents.length,
    chatSyncFingerprint: fingerprintRows(rows),
  };
}

function summarizeQuoContactIndex(records) {
  const contacts = records.filter(({ kind }) => kind === 'contact');
  const phoneLookups = records.filter(({ kind }) => kind === 'phone_lookup');
  const contactRows = orderById(
    contacts.map(({ legacy_key: id, payload }) => ({
      id,
      status: payload.stale_at == null ? 'active' : 'stale',
    })),
  ).map(({ id, status }) => ['contact', id, status]);
  const phoneRows = orderById(
    phoneLookups.map(({ legacy_key: id, payload }) => ({
      id,
      contactId: payload.contact_id,
    })),
  ).map(({ id, contactId }) => ['phone_lookup', id, contactId]);

  return {
    importedQuoContacts: contacts.length,
    importedQuoPhoneLookups: phoneLookups.length,
    quoContactIndexFingerprint: fingerprintRows([...contactRows, ...phoneRows]),
  };
}

function summarizeBroadcastHistory(records) {
  const campaigns = records.filter(({ kind }) => kind === 'campaign');
  const audit = records.filter(({ kind }) => kind === 'campaign_audit');
  const events = records.filter(({ kind }) => kind === 'campaign_event');
  const fieldsByKind = {
    campaign: ['campaignId', 'status', 'channel'],
    campaign_audit: ['campaignId', 'action'],
    campaign_event: ['campaignId', 'eventType', 'channel'],
  };
  const asText = (value) => (typeof value === 'string' ? value : null);
  const rows = [campaigns, audit, events].flatMap((group) =>
    orderById(
      group.map(({ kind, legacy_key: id, payload }) => ({
        kind,
        id,
        record: payload.record,
      })),
    ).map(({ kind, id, record }) => {
      const [campaignId, state, channel] = fieldsByKind[kind].map((field) =>
        asText(record[field]),
      );
      return [kind, id, campaignId, state, channel ?? null];
    }),
  );
  return {
    importedBroadcastCampaigns: campaigns.length,
    importedBroadcastAuditRecords: audit.length,
    importedBroadcastDeliveryEvents: events.length,
    broadcastHistoryFingerprint: fingerprintRows(rows),
  };
}

function summarizeClients(rows) {
  return {
    clients: rows.length,
    clientDirectoryFingerprint: fingerprintRows(
      orderById(rows).map(({ id, legacy_key, contact }) => [
        id,
        legacy_key,
        legacy_key, // A fresh import uses the legacy key for current contact matching.
        contact.firstName,
        contact.lastName,
        contact.address,
        contact.phone,
        contact.email,
      ]),
    ),
  };
}

function summarizeCrewRoster(rows) {
  const active = rows.filter(({ status }) => status === 'active').length;
  return {
    roster: rows.length,
    activeRoster: active,
    inactiveRoster: rows.length - active,
    rosterFingerprint: fingerprintRows(
      orderById(rows).map((row) => [
        row.id,
        row.legacy_record.fullName,
        row.status,
        sumDecimals([row.hourly_rate]),
      ]),
    ),
  };
}

function summarizeCrewHistory(rows) {
  return {
    history: rows.length,
    scheduledHistory: rows.filter(({ status }) => status === 'scheduled')
      .length,
    completedHistory: rows.filter(({ status }) => status === 'completed')
      .length,
    cancelledHistory: rows.filter(({ status }) => status === 'cancelled')
      .length,
    historyFingerprint: fingerprintRows(
      orderById(rows).map((row) => [
        row.id,
        row.employee_id,
        row.job_id,
        row.assignment_id,
        row.continuity_id,
        row.linked_hours_id,
        row.status,
        sumDecimals([row.hours_worked]),
        row.legacy_record.scheduledStart,
        row.legacy_record.scheduledEnd,
        row.legacy_record.runStartedAt,
        row.legacy_record.runEndedAt,
      ]),
    ),
  };
}

function summarizeCrewHours(rows) {
  return {
    hourEntries: rows.length,
    totalHours: sumHours(rows),
    hoursFingerprint: fingerprintRows(
      orderById(rows).map((row) => [
        row.id,
        row.employee_id,
        row.job_id,
        row.assignment_id,
        row.history_id,
        row.work_date,
        row.source,
        sumDecimals([row.hours]),
      ]),
    ),
  };
}

function buildReconciliationBaseline(archive, companyId, accountKey) {
  if (
    typeof companyId !== 'string' ||
    companyId.length !== 36 ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(companyId)
  ) {
    throw new Error('Provide the approved company UUID.');
  }
  if (
    typeof accountKey !== 'string' ||
    !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(accountKey) ||
    accountKey.trim() !== accountKey
  ) {
    throw new Error('Provide the approved Google address account key.');
  }
  const address = readAddressSnapshot(archive);
  // The verified archive reader orders the validated ASCII month and metric keys.
  // The database uses the same ordering and includes a row for an empty account.
  const counterLines = address.rows.map(({ month_key, metric, count }) =>
    [accountKey, month_key, metric, count].join(':'),
  );
  const counterFingerprint = createHash('sha256')
    .update(
      counterLines.length ? counterLines.join('\n') : `${accountKey}:-:-:-`,
    )
    .digest('hex');
  const entries = readEntriesSnapshot(archive);
  const crew = readCrewSnapshot(archive);
  const communications = readCommunicationsSnapshot(archive);
  const importedReadMarkers = communications.records.filter(
    ({ kind }) => kind === 'read_marker',
  );
  const importedSuppressions = communications.records.filter(
    ({ kind }) => kind === 'suppression',
  );
  const quoUsage = communications.records.filter(
    ({ kind }) => kind === 'monthly_usage',
  );
  const count = (kind) =>
    communications.records.filter((row) => row.kind === kind).length;

  // The snapshot reader returns links in SQLite's binary client ID order.
  const importedLinks = communications.records
    .filter(({ kind }) => kind === 'client_link')
    .map(({ legacy_key, client_key, payload }) => [
      legacy_key,
      client_key,
      payload.quo_contact_id,
    ]);

  return {
    companyId: companyId.toLowerCase(),
    addresses: {
      accounts: 1,
      counterRows: address.rows.length,
      counterFingerprint,
      importedAccounts: 1,
      importedCounterRows: address.rows.length,
    },
    entries: {
      ...summarizeClients(entries.clients),
      opportunities: entries.opportunities.length,
      openOpportunities: entries.opportunities.filter(
        (row) => row.sales_status === 'open',
      ).length,
      acceptedOpportunities: entries.opportunities.filter(
        (row) => row.sales_status === 'accepted',
      ).length,
      notProceedingOpportunities: entries.opportunities.filter(
        (row) => row.sales_status === 'not-proceeding',
      ).length,
      ...acceptedQuoteTotals(entries.opportunities),
      opportunityFingerprint: opportunityFingerprint(entries.opportunities),
      jobs: entries.jobs.length,
      ...summarizeBookings(entries.jobs),
      ...summarizeJobExecution(entries.jobs),
      importRecorded: true,
    },
    crew: {
      ...summarizeCrewRoster(crew.roster),
      ...summarizeCrewHistory(crew.history),
      assignments: crew.assignments.length,
      assignmentFingerprint: fingerprintRows(
        orderById(crew.assignments).map(({ id, job_id }) => [id, job_id]),
      ),
      ...summarizeCrewHours(crew.hours),
      importRecorded: true,
    },
    communications: {
      conversations: count('conversation'),
      messages: count('message'),
      chatRoutingFingerprint: chatRoutingFingerprint(communications.records),
      importedReadMarkers: importedReadMarkers.length,
      importedReadMarkerFingerprint: fingerprintRows(
        orderById(
          importedReadMarkers.map(({ legacy_key: id, payload }) => ({
            id,
            payload,
          })),
        ).map(({ id, payload }) => [
          id,
          payload.conversation_id,
          typeof payload.last_read_at === 'string'
            ? payload.last_read_at
            : null,
        ]),
      ),
      runtimeReadMarkers: 0,
      ...summarizeChatSync(communications.records),
      ...summarizeQuoContactIndex(communications.records),
      importedClientLinks: importedLinks.length,
      importedClientLinkFingerprint: fingerprintRows(importedLinks),
      runtimeClientLinks: 0,
      importedSuppressions: importedSuppressions.length,
      importedSuppressionFingerprint: fingerprintRows(
        orderById(
          importedSuppressions.map(({ legacy_key, payload }) => ({
            id: legacy_key,
            record: payload.record,
          })),
        ).map(({ id, record }) => [id, record.channel, record.value]),
      ),
      runtimeSuppressions: 0,
      heldDispatches: communications.held.length,
      heldDispatchFingerprint: fingerprintRows(
        orderById(
          communications.held.map(({ campaign_id: id }) => ({ id })),
        ).map(({ id }) => [id]),
      ),
      ...summarizeBroadcastHistory(communications.records),
      quoUsageMonths: quoUsage.length,
      quoUsageFingerprint: fingerprintRows(
        orderById(
          quoUsage.map(({ legacy_key: id, payload }) => ({ id, payload })),
        ).map(({ id, payload }) => [
          id,
          payload.month,
          String(payload.requests),
          String(payload.successes),
          String(payload.failures),
          String(payload.rate_limited),
        ]),
      ),
      importRecorded: true,
    },
  };
}

function main(args) {
  const { values } = parseArgs({
    args,
    options: {
      backup: { type: 'string' },
      company: { type: 'string' },
      account: { type: 'string' },
      output: { type: 'string' },
      'one-dedicated-address-account': { type: 'boolean' },
    },
  });
  if (
    !values.backup ||
    !values.company ||
    !values.account ||
    !values.output ||
    !values['one-dedicated-address-account']
  ) {
    throw new Error(
      'Provide --backup, --company, --account, --output, and --one-dedicated-address-account.',
    );
  }
  const baseline = buildReconciliationBaseline(
    values.backup,
    values.company,
    values.account,
  );
  try {
    writeFileSync(values.output, JSON.stringify(baseline, null, 2) + '\n', {
      flag: 'wx',
    });
  } catch {
    throw new Error('Could not create the baseline. Choose a new output file.');
  }
  process.stdout.write('Reconciliation baseline created.\n');
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = {
  acceptedQuoteTotals,
  buildReconciliationBaseline,
  sumHours,
  summarizeBookings,
};

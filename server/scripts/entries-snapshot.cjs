const { createHash } = require('node:crypto');
const Database = require('better-sqlite3');
const {
  readBackupManifest,
  verifyBackupStore,
} = require('./sqlite-archive.cjs');

class EntriesImportError extends Error {}

const digest = (value) => createHash('sha256').update(value).digest('hex');
const object = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const clean = (value) => value?.trim().toLowerCase() ?? '';
const phoneDigits = (value) => value.replace(/\D/g, '');
const timestamp = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
    value,
  ) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value.slice(0, 10) + 'T00:00:00.000Z').toISOString().slice(0, 10) ===
    value.slice(0, 10);

function readStore(filePath, namespace, read) {
  const db = new Database(filePath, { readonly: true, fileMustExist: true });
  try {
    const versions = db
      .prepare(
        'SELECT version FROM ecocut_schema_migrations WHERE namespace = ? ORDER BY version',
      )
      .pluck()
      .all(namespace);
    if (versions.length !== 1 || versions[0] !== 1) {
      throw new EntriesImportError('Unsupported snapshot schema: ' + namespace);
    }
    return read(db);
  } finally {
    db.close();
  }
}

function readEntriesSnapshot(archivePath, projectCrew) {
  try {
    const manifest = readBackupManifest(archivePath);
    const stores = new Map(
      manifest.databases.map(({ name }) => [
        name,
        verifyBackupStore(archivePath, manifest, name),
      ]),
    );
    const entries = stores.get('entries');
    const employees = stores.get('employees');
    const rows = readStore(entries.filePath, 'entries', (db) =>
      db.prepare('SELECT id, payload FROM entries ORDER BY id').all(),
    );
    const crew = readStore(employees.filePath, 'employees', (db) =>
      db
        .prepare("SELECT payload FROM employees_state WHERE id = 'default'")
        .pluck()
        .get(),
    );
    const rawCrew = crew === undefined ? null : JSON.parse(crew);
    const entriesData = mapEntries(rows, rawCrew);
    return {
      snapshotHash: digest(entries.sha256 + ':' + employees.sha256),
      ...entriesData,
      ...(projectCrew && { crew: projectCrew(rawCrew, entriesData.jobs) }),
    };
  } catch (error) {
    if (error instanceof EntriesImportError) throw error;
    throw new EntriesImportError('Could not verify or read the SQLite backup.');
  }
}

function readCrewLinks(crew) {
  if (crew === null) return new Set();
  if (
    !object(crew) ||
    !Array.isArray(crew.history) ||
    !Array.isArray(crew.hours)
  ) {
    throw new EntriesImportError('Invalid crew snapshot.');
  }
  const links = new Set();
  for (const row of [...crew.history, ...crew.hours]) {
    if (
      !object(row) ||
      (row.jobEntryId != null &&
        (typeof row.jobEntryId !== 'string' || !row.jobEntryId.trim()))
    ) {
      throw new EntriesImportError('Invalid crew job reference.');
    }
    if (row.jobEntryId != null) links.add(row.jobEntryId);
  }
  return links;
}

// This deliberately matches EntriesService.computeClientKey for SQLite v1.
function legacyClientKey({ firstName, lastName, address, email, phone }) {
  const digits = phoneDigits(phone);
  return (
    clean(email) ||
    (digits
      ? digits +
        '::' +
        (clean(address) || (firstName + '::' + lastName).toLowerCase())
      : (firstName + '::' + lastName + '::' + address).toLowerCase())
  );
}

const normalizers = {
  firstName: clean,
  lastName: clean,
  address: clean,
  phone: phoneDigits,
  email: clean,
};

function indexPossibleMatches(contact, legacyKey, matches, stop) {
  const { firstName, lastName, phone, address } = contact;
  const name = clean(firstName) + ' ' + clean(lastName);
  const digits = phoneDigits(phone);
  const site = clean(address);
  for (const [kind, left, right] of [
    ['phone-address', digits, site],
    ['phone-name', digits, name.trim()],
    ['name-address', name.trim(), site],
  ]) {
    if (!left || !right) continue;
    const key = JSON.stringify([kind, left, right]);
    if (matches.has(key) && matches.get(key) !== legacyKey)
      stop('Possible split client');
    matches.set(key, legacyKey);
  }
}

function validExecution(execution) {
  if (
    !object(execution) ||
    !['scheduled', 'running', 'completed'].includes(execution.status)
  )
    return false;
  const { status, startedAt, endedAt, updatedAt, totalHours, crew } = execution;
  return (
    timestamp(updatedAt) &&
    (startedAt == null || timestamp(startedAt)) &&
    (endedAt == null || timestamp(endedAt)) &&
    (status !== 'running' || startedAt != null) &&
    (status === 'completed' ? endedAt != null : endedAt == null) &&
    (startedAt == null ||
      endedAt == null ||
      Date.parse(endedAt) >= Date.parse(startedAt)) &&
    Number.isFinite(totalHours) &&
    totalHours >= 0 &&
    Array.isArray(crew) &&
    crew.every(
      (member) =>
        object(member) &&
        typeof member.employeeId === 'string' &&
        !!member.employeeId.trim() &&
        typeof member.fullName === 'string' &&
        Number.isFinite(member.hoursWorked) &&
        member.hoursWorked >= 0,
    )
  );
}

function readEntry({ id, payload }, stop) {
  const entry = JSON.parse(payload);
  if (
    typeof id !== 'string' ||
    !id.trim() ||
    !object(entry) ||
    entry.id !== id ||
    !object(entry.form) ||
    !object(entry.hedges) ||
    !timestamp(entry.createdAt) ||
    !['customer', 'warm-lead'].includes(entry.variant)
  )
    stop('Invalid entry');
  const { form, calendar, execution, createdAt } = entry;
  for (const field of [
    'firstName',
    'lastName',
    'address',
    'phone',
    'jobType',
    'jobValue',
  ]) {
    if (typeof form[field] !== 'string') stop('Invalid entry form');
  }
  if (form.email != null && typeof form.email !== 'string')
    stop('Invalid entry email');
  for (const field of ['clientNameSnapshot', 'displayLabel', 'followUpNote']) {
    if (entry[field] != null && typeof entry[field] !== 'string')
      stop('Invalid entry notes or labels');
  }
  const status =
    entry.salesStatus ?? (entry.variant === 'customer' ? 'accepted' : 'open');
  const changedAt = entry.salesStatusChangedAt ?? createdAt;
  const acceptedAt = entry.acceptedAt ?? null;
  if (
    !['open', 'accepted', 'not-proceeding'].includes(status) ||
    !timestamp(changedAt) ||
    (acceptedAt !== null && (!timestamp(acceptedAt) || status !== 'accepted'))
  )
    stop('Invalid sales lifecycle');
  if (
    calendar != null &&
    (!object(calendar) ||
      !timestamp(calendar.start) ||
      !timestamp(calendar.end) ||
      Date.parse(calendar.end) <= Date.parse(calendar.start) ||
      ['timeZone', 'eventId'].some(
        (key) => calendar[key] != null && typeof calendar[key] !== 'string',
      ))
  ) {
    stop('Invalid job calendar');
  }
  if (execution != null && !validExecution(execution))
    stop('Invalid job execution');
  return { entry, status, changedAt, acceptedAt };
}

function mapEntries(rows, crew) {
  const links = readCrewLinks(crew);
  const clients = new Map();
  const matches = new Map();
  const opportunities = [];
  const jobs = [];
  for (const [index, row] of rows.entries()) {
    const stop = (reason) => {
      throw new EntriesImportError(
        reason + ' at entry row ' + (index + 1) + '.',
      );
    };
    const { entry, status, changedAt, acceptedAt } = readEntry(row, stop);
    const { id, form, calendar, execution } = entry;
    const key = legacyClientKey(form);
    const prior = clients.get(key);
    const contact = { ...prior?.contact };
    for (const [field, normalize] of Object.entries(normalizers)) {
      const next = form[field] ?? '';
      if (
        normalize(contact[field] ?? '') &&
        normalize(next) &&
        normalize(contact[field]) !== normalize(next)
      ) {
        stop('Conflicting client details');
      }
      contact[field] = normalize(next) ? next : (contact[field] ?? '');
    }
    if (
      !Object.entries(normalizers).some(([field, normalize]) =>
        normalize(contact[field]),
      )
    )
      stop('Missing client identity');
    indexPossibleMatches(contact, key, matches, stop);
    const clientId = prior?.id ?? digest(key);
    clients.set(key, { id: clientId, legacy_key: key, contact });

    opportunities.push({
      id,
      client_id: clientId,
      sales_status: status,
      created_at: entry.createdAt,
      status_changed_at: changedAt,
      accepted_at: acceptedAt,
      legacy_entry: entry,
    });
    const hasCrewLink = links.delete(id);
    if (status === 'accepted' || execution != null || hasCrewLink) {
      jobs.push({
        opportunity_id: id,
        calendar: calendar ?? null,
        execution: execution ?? null,
      });
    }
  }
  if (links.size)
    throw new EntriesImportError(
      'Unresolved crew job references: ' + links.size + '.',
    );
  return { clients: [...clients.values()], opportunities, jobs };
}

module.exports = { EntriesImportError, readEntriesSnapshot, timestamp };

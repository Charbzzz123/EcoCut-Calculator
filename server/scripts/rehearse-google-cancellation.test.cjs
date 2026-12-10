const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  loadRehearsalSettings,
  inspectFixtures,
} = require('./rehearse-google-cancellation.cjs');

const companyId = '00000000-0000-4000-8000-000000000001';
const jobId = '00000000-0000-4000-8000-000000000002';
const controlJobId = '00000000-0000-4000-8000-000000000003';
const settings = {
  companyId,
  jobId,
  controlJobId,
  calendarId: 'calendar-fixture',
  port: 3000,
};
const env = {
  NODE_ENV: 'test',
  ECOGRAND_SYNTHETIC_CALENDAR_DELETE_COMPANY_ID: companyId,
  ECOGRAND_SYNTHETIC_CALENDAR_DELETE_ID: settings.calendarId,
  ECOGRAND_CALENDAR_REHEARSAL_JOB_ID: jobId,
  ECOGRAND_CALENDAR_REHEARSAL_CONTROL_JOB_ID: controlJobId,
  ECOGRAND_CALENDAR_REHEARSAL_OWNER_TOKEN: 'synthetic-token',
};

function fixture() {
  const start = '2099-01-01T12:00:00Z';
  const end = '2099-01-01T13:00:00Z';
  const entries = new Map();
  const events = new Map();
  const calls = [];
  for (const id of [jobId, controlJobId]) {
    const eventId = 'event-' + id;
    entries.set(id, { id, calendar: { eventId, start, end } });
    events.set(eventId, {
      id: eventId,
      status: 'confirmed',
      etag: '"test-revision"',
      start: { dateTime: start },
      end: { dateTime: end },
      extendedProperties: {
        private: {
          ecograndCompanyId: companyId,
          ecograndEntryId: id,
          ecograndSyntheticCancellation: 'true',
        },
      },
    });
  }
  const api = async (method, path) => {
    calls.push({ method, path });
    assert.equal(method, 'GET');
    if (path.endsWith('/verification')) return { verified: true };
    return entries.get(path.split('/').at(-1));
  };
  const getEvent = async (id) => events.get(id) ?? null;
  return { entries, events, calls, api, getEvent };
}

test('rehearsal requires an explicit non-production calendar and two fixtures', () => {
  assert.deepEqual(loadRehearsalSettings(env), {
    ...settings,
    token: 'synthetic-token',
  });
  for (const overrides of [
    { NODE_ENV: 'production' },
    { ECOGRAND_SYNTHETIC_CALENDAR_DELETE_ID: 'primary' },
    { ECOGRAND_CALENDAR_REHEARSAL_CONTROL_JOB_ID: jobId },
    { ECOGRAND_CALENDAR_REHEARSAL_OWNER_TOKEN: '' },
  ])
    assert.throws(() => loadRehearsalSettings({ ...env, ...overrides }));
});

test('fixture inspection performs only reads and requires the exact job ownership tags', async () => {
  const { api, getEvent, calls, entries, events } = fixture();
  const result = await inspectFixtures(settings, api, getEvent);
  assert.equal(result.target.entry.id, jobId);
  assert.equal(result.control.entry.id, controlJobId);
  assert.equal(calls.length, 4);
  const eventId = entries.get(jobId).calendar.eventId;
  events.get(eventId).extendedProperties.private.ecograndEntryId = controlJobId;
  await assert.rejects(
    inspectFixtures(settings, api, getEvent),
    /does not match/,
  );
});

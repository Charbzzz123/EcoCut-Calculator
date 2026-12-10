const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  loadRehearsalSettings,
  inspectFixtures,
  rehearseCancellation,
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
    return structuredClone(entries.get(path.split('/').at(-1)));
  };
  const getEvent = async (id) => structuredClone(events.get(id) ?? null);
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

function executionFixture({ badPreview, changedControl, leavesTarget } = {}) {
  const { api: read, getEvent, calls, entries, events } = fixture();
  const target = entries.get(jobId).calendar;
  const revision = events.get(target.eventId).etag;
  const requestId = '00000000-0000-4000-8000-000000000004';
  const writes = [];
  const completed = {
    requestId,
    status: 'cancelled',
    completedAt: '2099-01-01T10:00:00Z',
  };
  const api = async (method, path, status) => {
    if (method === 'GET') return read(method, path, status);
    writes.push({ path, status });
    assert.ok(path.includes(jobId));
    if (path.endsWith('/cancellation-requests')) {
      return {
        ...target,
        eventRevision: revision,
        requestId,
        expiresAt: '2099-01-01T11:00:00Z',
        ...badPreview,
      };
    }
    if (path.endsWith('/confirm')) return { requestId, status: 'confirmed' };
    assert.ok(path.endsWith('/execute'));
    if (leavesTarget) return completed;
    entries.get(jobId).calendar = undefined;
    events.delete(target.eventId);
    if (changedControl) {
      events.get(entries.get(controlJobId).calendar.eventId).etag = '"changed"';
    }
    return completed;
  };
  return { api, getEvent, calls, writes, requestId };
}

test('execution must be explicit and verifies the exact target, retry and unchanged control', async () => {
  const f = executionFixture();
  assert.deepEqual(await rehearseCancellation(settings, f.api, f.getEvent), {
    executed: false,
  });
  assert.deepEqual(f.writes, []);
  const confirmations = [];
  assert.deepEqual(
    await rehearseCancellation(settings, f.api, f.getEvent, {
      execute: true,
      onRequest: (id) => confirmations.push(id),
    }),
    { executed: true, requestId: f.requestId },
  );
  assert.deepEqual(confirmations, [f.requestId]);
  assert.deepEqual(
    f.writes.map(({ path }) => path.split('/').at(-1)),
    ['cancellation-requests', 'confirm', 'execute', 'execute'],
  );
});

test('refuses a replacement event or revision even when the booking times match', async () => {
  for (const badPreview of [
    { eventId: 'replacement' },
    { eventRevision: '"replacement"' },
  ]) {
    const f = executionFixture({ badPreview });
    await assert.rejects(
      rehearseCancellation(settings, f.api, f.getEvent, { execute: true }),
      /preview did not match/,
    );
    assert.equal(f.writes.length, 1);
  }
});

test('fails if the target survives or if the control event changes', async () => {
  for (const [options, message] of [
    [{ changedControl: true }, /control booking changed/],
    [{ leavesTarget: true }, /target booking is still present/],
  ]) {
    const f = executionFixture(options);
    await assert.rejects(
      rehearseCancellation(settings, f.api, f.getEvent, { execute: true }),
      message,
    );
  }
});

test('local HTTP client authenticates but refuses to follow redirects', async () => {
  const { createServer } = require('node:http');
  const { createLocalApi } = require('./rehearse-google-cancellation.cjs');
  const visited = [];
  const server = createServer((request, response) => {
    visited.push([request.url, request.headers.authorization]);
    if (request.url === '/redirect')
      response.writeHead(302, { Location: '/other' }).end();
    else
      response
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end('{"ok":true}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const api = createLocalApi({
      port: server.address().port,
      token: 'fixture-token',
    });
    assert.deepEqual(await api('GET', '/check', 200), { ok: true });
    await assert.rejects(api('GET', '/redirect', 200));
    assert.deepEqual(visited, [
      ['/check', 'Bearer fixture-token'],
      ['/redirect', 'Bearer fixture-token'],
    ]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

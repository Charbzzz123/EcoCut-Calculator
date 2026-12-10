const { isDeepStrictEqual } = require('node:util');

class RehearsalError extends Error {}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function loadRehearsalSettings(env) {
  const companyId =
    env.ECOGRAND_SYNTHETIC_CALENDAR_DELETE_COMPANY_ID?.toLowerCase();
  const calendarId = env.ECOGRAND_SYNTHETIC_CALENDAR_DELETE_ID;
  const jobId = env.ECOGRAND_CALENDAR_REHEARSAL_JOB_ID?.toLowerCase();
  const controlJobId =
    env.ECOGRAND_CALENDAR_REHEARSAL_CONTROL_JOB_ID?.toLowerCase();
  const port = Number(env.ECOGRAND_CALENDAR_REHEARSAL_PORT ?? '3000');
  const token = env.ECOGRAND_CALENDAR_REHEARSAL_OWNER_TOKEN;
  if (
    !['development', 'test'].includes(env.NODE_ENV) ||
    ![companyId, jobId, controlJobId].every(
      (value) => value && uuid.test(value),
    ) ||
    jobId === controlJobId ||
    !calendarId?.trim() ||
    calendarId.toLowerCase() === 'primary' ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !token ||
    /\s/.test(token)
  ) {
    throw new RehearsalError(
      'Configure the dedicated test calendar, two distinct synthetic jobs, and a local owner token.',
    );
  }
  return { companyId, calendarId, jobId, controlJobId, port, token };
}

function createLocalApi({ port, token }) {
  return async (method, path, status) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (response.status !== status) {
      throw new RehearsalError(
        `Local API returned HTTP ${response.status}; expected HTTP ${status}.`,
      );
    }
    return response.json();
  };
}

function assertFixture(event, companyId, entryId, booking) {
  const tags = event?.extendedProperties?.private;
  if (
    event?.id !== booking.eventId ||
    event.status !== 'confirmed' ||
    typeof event.etag !== 'string' ||
    !event.etag.trim() ||
    event.recurringEventId ||
    event.recurrence?.length ||
    event.attendeesOmitted ||
    event.attendees?.length ||
    tags?.ecograndCompanyId !== companyId ||
    tags.ecograndEntryId !== entryId ||
    tags.ecograndSyntheticCancellation !== 'true' ||
    Date.parse(event.start?.dateTime) !== Date.parse(booking.start) ||
    Date.parse(event.end?.dateTime) !== Date.parse(booking.end)
  ) {
    throw new RehearsalError(
      'A Google event does not match its dedicated synthetic job fixture.',
    );
  }
}

async function inspectFixtures(
  { companyId, jobId, controlJobId },
  api,
  getEvent,
) {
  const base = `/entries/postgres/companies/${companyId}`;
  const loadFixture = async (id) => {
    const path = `${base}/${id}`;
    const entry = await api('GET', path, 200);
    const booking = entry.calendar;
    if (
      entry.id !== id ||
      !booking?.eventId ||
      !(Date.parse(booking.start) > Date.now())
    ) {
      throw new RehearsalError(
        'Both jobs require future Google bookings on the dedicated test calendar.',
      );
    }
    const event = await getEvent(booking.eventId);
    assertFixture(event, companyId, id, booking);
    const verification = await api('GET', `${path}/calendar/verification`, 200);
    if (verification.verified !== true)
      throw new RehearsalError('The local API did not verify a fixture.');
    return { path, entry, event };
  };
  const target = await loadFixture(jobId);
  const control = await loadFixture(controlJobId);
  if (target.event.id === control.event.id)
    throw new RehearsalError('Use two distinct Google events.');
  return { target, control };
}

function openCompanyCalendar(settings, env, scopes) {
  const {
    loadCompanyCalendarConfigs,
  } = require('../dist/calendar/company-calendar.config');
  const {
    createGoogleCalendar,
  } = require('../dist/calendar/google-calendar-client');
  const config = loadCompanyCalendarConfigs(
    env.ECOGRAND_COMPANY_CALENDARS_JSON,
  ).get(settings.companyId);
  if (config?.calendarId !== settings.calendarId) {
    throw new RehearsalError(
      'The rehearsal calendar does not match the configured company calendar.',
    );
  }
  return createGoogleCalendar(config, scopes);
}

function googleReader(settings, env) {
  const calendar = openCompanyCalendar(settings, env, [
    'https://www.googleapis.com/auth/calendar.readonly',
  ]);
  return async (eventId) => {
    try {
      const { data } = await calendar.events.get(
        { calendarId: settings.calendarId, eventId },
        { timeout: 5000, retry: false },
      );
      return data;
    } catch (error) {
      if ([404, 410].includes(error?.response?.status)) return null;
      throw new RehearsalError('Google Calendar could not read a fixture.');
    }
  };
}

async function rehearseCancellation(
  settings,
  api,
  getEvent,
  { execute = false, onRequest = () => {} } = {},
) {
  const { target, control } = await inspectFixtures(settings, api, getEvent);
  if (!execute) return { executed: false };

  const requests = `${target.path}/calendar/cancellation-requests`;
  const preview = await api('POST', requests, 201);
  if (
    !uuid.test(preview.requestId ?? '') ||
    preview.eventId !== target.event.id ||
    preview.eventRevision !== target.event.etag ||
    preview.start !== target.entry.calendar.start ||
    preview.end !== target.entry.calendar.end ||
    !(Date.parse(preview.expiresAt) > Date.now())
  ) {
    throw new RehearsalError(
      'The cancellation preview did not match the verified fixture.',
    );
  }

  onRequest(preview.requestId);
  const requestPath = `${requests}/${preview.requestId}`;
  const confirmation = await api('POST', `${requestPath}/confirm`, 200);
  if (
    confirmation.requestId !== preview.requestId ||
    confirmation.status !== 'confirmed'
  ) {
    throw new RehearsalError('The API did not confirm the expected request.');
  }

  const executePath = `${requestPath}/execute`;
  const completed = await api('POST', executePath, 200);
  if (
    completed.requestId !== preview.requestId ||
    completed.status !== 'cancelled' ||
    !Number.isFinite(Date.parse(completed.completedAt))
  ) {
    throw new RehearsalError(
      'The API did not complete the expected cancellation.',
    );
  }
  const retry = await api('POST', executePath, 200);
  if (!isDeepStrictEqual(retry, completed)) {
    throw new RehearsalError(
      'The retry did not return the recorded cancellation.',
    );
  }

  const [targetEntry, targetEvent, controlEntry, controlEvent] =
    await Promise.all([
      api('GET', target.path, 200),
      getEvent(target.event.id),
      api('GET', control.path, 200),
      getEvent(control.event.id),
    ]);
  if (
    targetEntry.id !== target.entry.id ||
    targetEntry.calendar ||
    (targetEvent !== null &&
      (targetEvent.id !== target.event.id ||
        targetEvent.status !== 'cancelled'))
  ) {
    throw new RehearsalError('The target booking is still present.');
  }
  if (
    controlEntry.id !== control.entry.id ||
    !isDeepStrictEqual(controlEntry.calendar, control.entry.calendar) ||
    controlEvent?.etag !== control.event.etag
  ) {
    throw new RehearsalError(
      'The control booking changed during the rehearsal.',
    );
  }
  assertFixture(
    controlEvent,
    settings.companyId,
    control.entry.id,
    control.entry.calendar,
  );
  return { executed: true, requestId: preview.requestId };
}

async function main(args, env) {
  const execute = args.length === 1 && args[0] === '--execute';
  if (args.length && !execute)
    throw new RehearsalError(
      'Use no arguments for preflight or --execute for the synthetic rehearsal.',
    );
  const settings = loadRehearsalSettings(env);
  const result = await rehearseCancellation(
    settings,
    createLocalApi(settings),
    googleReader(settings, env),
    {
      execute,
      onRequest: (id) => process.stdout.write(`Rehearsal request ${id}.\n`),
    },
  );
  process.stdout.write(
    result.executed
      ? 'Verified target cancellation, repeat execution, and unchanged control booking.\n'
      : 'Synthetic target and control bookings verified.\n',
  );
}

if (require.main === module) {
  main(process.argv.slice(2), process.env).catch((error) => {
    process.stderr.write(
      error instanceof RehearsalError
        ? error.message + '\n'
        : 'Calendar rehearsal did not complete. Check the runbook before retrying.\n',
    );
    process.exitCode = 1;
  });
}

module.exports = {
  RehearsalError,
  assertFixture,
  openCompanyCalendar,
  loadRehearsalSettings,
  inspectFixtures,
  createLocalApi,
  rehearseCancellation,
};

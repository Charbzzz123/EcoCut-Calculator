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
    throw new Error(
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
      throw new Error(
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
    throw new Error(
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
      throw new Error(
        'Both jobs require future Google bookings on the dedicated test calendar.',
      );
    }
    const event = await getEvent(booking.eventId);
    assertFixture(event, companyId, id, booking);
    const verification = await api('GET', `${path}/calendar/verification`, 200);
    if (verification.verified !== true)
      throw new Error('The local API did not verify a fixture.');
    return { path, entry, event };
  };
  const target = await loadFixture(jobId);
  const control = await loadFixture(controlJobId);
  if (target.event.id === control.event.id)
    throw new Error('Use two distinct Google events.');
  return { target, control };
}

function googleReader(settings, env) {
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
    throw new Error(
      'The rehearsal calendar does not match the configured company calendar.',
    );
  }
  const calendar = createGoogleCalendar(config, [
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
      throw new Error('Google Calendar could not read a fixture.');
    }
  };
}

async function main(args, env) {
  if (args.length) throw new Error('This command takes no arguments.');
  const settings = loadRehearsalSettings(env);
  await inspectFixtures(
    settings,
    createLocalApi(settings),
    googleReader(settings, env),
  );
  process.stdout.write('Synthetic target and control bookings verified.\n');
}

if (require.main === module) {
  main(process.argv.slice(2), process.env).catch(() => {
    process.stderr.write(
      'Calendar rehearsal could not verify its fixtures. Check the runbook and configuration.\n',
    );
    process.exitCode = 1;
  });
}

module.exports = { loadRehearsalSettings, inspectFixtures, createLocalApi };

const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { Client } = require('pg');
const {
  RehearsalError,
  assertFixture,
  createLocalApi,
  loadRehearsalSettings,
  openCompanyCalendar,
} = require('./rehearse-google-cancellation.cjs');

const marker = 'EcoGrand synthetic cancellation rehearsal';
const hourMs = 3600000;
const options = { timeout: 5000, retry: false };

function testDatabase(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new RehearsalError('Configure both disposable PostgreSQL URLs.');
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/^\/ecogrand_test_[a-z0-9_]+$/.test(url.pathname) ||
    url.search ||
    url.hash
  ) {
    throw new RehearsalError(
      'Fixture preparation requires disposable loopback PostgreSQL URLs.',
    );
  }
  return url;
}

function loadPreparationSettings(env) {
  const settings = loadRehearsalSettings(env);
  const api = testDatabase(env.ECOGRAND_SYNTHETIC_JOB_RUNS_DATABASE_URL);
  const fixture = testDatabase(env.ECOGRAND_CALENDAR_FIXTURE_DATABASE_URL);
  if (
    api.hostname !== fixture.hostname ||
    (api.port || '5432') !== (fixture.port || '5432') ||
    api.pathname !== fixture.pathname
  ) {
    throw new RehearsalError(
      'The fixture admin and API must use the same disposable database.',
    );
  }
  const start = env.ECOGRAND_CALENDAR_REHEARSAL_START;
  if (
    !start ||
    !(Date.parse(start) > Date.now()) ||
    new Date(start).toISOString() !== start
  ) {
    throw new RehearsalError(
      'Set a future rehearsal start in UTC ISO format with milliseconds.',
    );
  }
  return { ...settings, databaseUrl: fixture.href, start };
}

function fixturePlans(settings) {
  return [settings.jobId, settings.controlJobId].map((id, index) => {
    const time = Date.parse(settings.start) + 2 * index * hourMs;
    return {
      id,
      booking: {
        eventId: createHash('sha256')
          .update(JSON.stringify([marker, settings.companyId, id]))
          .digest('hex'),
        start: new Date(time).toISOString(),
        end: new Date(time + hourMs).toISOString(),
      },
    };
  });
}

async function checkApiJobs(settings, plans, api) {
  for (const { id, booking } of plans) {
    const entry = await api(
      'GET',
      `/entries/postgres/companies/${settings.companyId}/${id}`,
      200,
    );
    if (
      entry.id !== id ||
      entry.salesStatus !== 'accepted' ||
      entry.execution ||
      (entry.calendar && !isDeepStrictEqual(entry.calendar, booking))
    ) {
      throw new RehearsalError(
        'Fixture jobs must be accepted, unused, and free of other bookings.',
      );
    }
  }
}

async function checkFixtureRows(db, { companyId }, plans, link) {
  await db.query('BEGIN');
  try {
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('job-runs:' || $1::uuid::text, 0))",
      [companyId],
    );
    for (const { id, booking } of plans) {
      const {
        rows: [job],
      } = await db.query(
        `SELECT job.calendar, job.execution, opportunity.sales_status,
           EXISTS (SELECT 1 FROM crm_crew.history WHERE company_id = $1 AND job_id = $2) AS crew,
           EXISTS (SELECT 1 FROM crm_entries.booking_cancellation_requests
                   WHERE company_id = $1 AND job_id = $2 AND confirmed_at IS NOT NULL) AS confirmed
         FROM crm_entries.jobs AS job
         JOIN crm_entries.opportunities AS opportunity
           ON (opportunity.company_id, opportunity.id) = (job.company_id, job.opportunity_id)
         WHERE job.company_id = $1 AND job.opportunity_id = $2 FOR UPDATE OF job, opportunity`,
        [companyId, id],
      );
      if (
        !job ||
        job.sales_status !== 'accepted' ||
        job.execution ||
        job.crew ||
        job.confirmed ||
        (job.calendar && !isDeepStrictEqual(job.calendar, booking))
      ) {
        throw new RehearsalError(
          'The disposable database has a missing or ineligible fixture job.',
        );
      }
      if (link && !job.calendar) {
        await db.query(
          'UPDATE crm_entries.jobs SET calendar = $3 WHERE company_id = $1 AND opportunity_id = $2',
          [companyId, id, booking],
        );
      }
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function ensureEvent(calendar, settings, { id, booking }) {
  const lookup = async () =>
    (
      await calendar.events.get(
        { calendarId: settings.calendarId, eventId: booking.eventId },
        options,
      )
    ).data;
  let event;
  try {
    event = await lookup();
  } catch (error) {
    if (error?.response?.status !== 404) throw error;
    try {
      event = (
        await calendar.events.insert(
          {
            calendarId: settings.calendarId,
            sendUpdates: 'none',
            requestBody: {
              id: booking.eventId,
              summary: 'EcoGrand synthetic rehearsal fixture',
              start: { dateTime: booking.start },
              end: { dateTime: booking.end },
              extendedProperties: {
                private: {
                  ecograndCompanyId: settings.companyId,
                  ecograndEntryId: id,
                  ecograndSyntheticCancellation: 'true',
                },
              },
              reminders: { useDefault: false },
            },
          },
          options,
        )
      ).data;
    } catch (insertError) {
      if (insertError?.response?.status !== 409) throw insertError;
      event = await lookup();
    }
  }
  assertFixture(event, settings.companyId, id, booking);
}

async function prepareFixtures(
  settings,
  { api, calendar, db },
  { create = false } = {},
) {
  const plans = fixturePlans(settings);
  await checkApiJobs(settings, plans, api);
  await checkFixtureRows(db, settings, plans, false);
  const { data } = await calendar.calendars.get(
    { calendarId: settings.calendarId },
    options,
  );
  if (data.id !== settings.calendarId || data.description !== marker) {
    throw new RehearsalError(
      'The Google calendar must have the exact synthetic rehearsal description.',
    );
  }
  if (!create) return { prepared: false };
  for (const plan of plans) await ensureEvent(calendar, settings, plan);
  await checkApiJobs(settings, plans, api);
  await checkFixtureRows(db, settings, plans, true);
  return { prepared: true };
}

async function main(args, env) {
  const create = args.length === 1 && args[0] === '--create';
  if (args.length && !create) {
    throw new RehearsalError(
      'Use no arguments for preflight or --create for fixture preparation.',
    );
  }
  const settings = loadPreparationSettings(env);
  const db = new Client({
    connectionString: settings.databaseUrl,
    connectionTimeoutMillis: 5000,
  });
  const scopes = ['https://www.googleapis.com/auth/calendar.readonly'];
  if (create) scopes.push('https://www.googleapis.com/auth/calendar.events');
  const calendar = openCompanyCalendar(settings, env, scopes);
  await db.connect();
  try {
    const result = await prepareFixtures(
      settings,
      { api: createLocalApi(settings), calendar, db },
      { create },
    );
    process.stdout.write(
      result.prepared
        ? 'Two synthetic bookings created or verified and linked.\n'
        : 'Dedicated calendar and disposable fixture jobs verified.\n',
    );
  } finally {
    await db.end();
  }
}

if (require.main === module) {
  main(process.argv.slice(2), process.env).catch((error) => {
    process.stderr.write(
      error instanceof RehearsalError
        ? error.message + '\n'
        : 'Fixture preparation did not complete. Check the runbook and retry with the same jobs and start.\n',
    );
    process.exitCode = 1;
  });
}

module.exports = { loadPreparationSettings, fixturePlans, prepareFixtures };

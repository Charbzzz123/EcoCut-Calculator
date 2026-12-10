const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  loadPreparationSettings,
  fixturePlans,
} = require('./prepare-google-cancellation-fixtures.cjs');

const env = {
  NODE_ENV: 'test',
  ECOGRAND_SYNTHETIC_CALENDAR_DELETE_COMPANY_ID:
    '00000000-0000-4000-8000-000000000001',
  ECOGRAND_SYNTHETIC_CALENDAR_DELETE_ID: 'test-calendar',
  ECOGRAND_CALENDAR_REHEARSAL_JOB_ID: '00000000-0000-4000-8000-000000000002',
  ECOGRAND_CALENDAR_REHEARSAL_CONTROL_JOB_ID:
    '00000000-0000-4000-8000-000000000003',
  ECOGRAND_CALENDAR_REHEARSAL_OWNER_TOKEN: 'fixture-token',
  ECOGRAND_SYNTHETIC_JOB_RUNS_DATABASE_URL:
    'postgres://runtime@127.0.0.1:5488/ecogrand_test_calendar',
  ECOGRAND_CALENDAR_FIXTURE_DATABASE_URL:
    'postgres://admin@127.0.0.1:5488/ecogrand_test_calendar',
  ECOGRAND_CALENDAR_REHEARSAL_START: '2099-12-01T12:00:00.000Z',
};

test('fixture settings reject remote, mismatched and non-test databases', () => {
  for (const url of [
    'postgres://admin@other-host:5488/ecogrand_test_calendar',
    'postgres://admin@127.0.0.1:5488/ecogrand_production',
    'postgres://admin@127.0.0.1:5489/ecogrand_test_calendar',
    'postgres://admin@127.0.0.1:5488/ecogrand_test_other',
    'postgres://admin@127.0.0.1:5488/ecogrand_test_calendar?host=other-host',
  ]) {
    assert.throws(
      () =>
        loadPreparationSettings({
          ...env,
          ECOGRAND_CALENDAR_FIXTURE_DATABASE_URL: url,
        }),
      /disposable/,
    );
  }
  assert.throws(
    () =>
      loadPreparationSettings({
        ...env,
        ECOGRAND_CALENDAR_REHEARSAL_START: '2000-01-01T00:00:00.000Z',
      }),
    /future rehearsal start/,
  );
});

test('the two fixture IDs are deterministic and their times do not overlap', () => {
  const config = loadPreparationSettings(env);
  const [target, control] = fixturePlans(config);
  assert.deepEqual(fixturePlans(config), [target, control]);
  assert.notEqual(target.booking.eventId, control.booking.eventId);
  assert.match(target.booking.eventId, /^[a-f0-9]{64}$/);
  assert.ok(target.booking.end < control.booking.start);
});

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { BadGatewayException, ConflictException } = require('@nestjs/common');
const http = require('supertest');

async function verifyBookingConfirmation({
  app,
  admin,
  scope,
  ownerId,
  ownerToken,
  otherCompanyId,
  issueToken,
  entryId,
  unrelatedEntryId,
  booking,
  setBooking,
  calendarFixture,
}) {
  const { companyId } = scope;
  const requests = (jobId = entryId, company = companyId) =>
    `/entries/postgres/companies/${company}/${jobId}/calendar/cancellation-requests`;
  const post = (path, token = ownerToken) => {
    const call = http(app.getHttpServer()).post(path);
    return token ? call.auth(token, { type: 'bearer' }) : call;
  };
  const preview = async () => (await post(requests()).expect(201)).body;
  const confirm = (id, token, path = requests()) =>
    post(`${path}/${id}/confirm`, token);
  const getRow = async (id) =>
    (
      await admin.query(
        'SELECT confirmed_at FROM crm_entries.booking_cancellation_requests WHERE company_id = $1 AND job_id = $2 AND id = $3',
        [companyId, entryId, id],
      )
    ).rows[0];

  await post(requests(), null).expect(401);
  await post(requests(entryId, otherCompanyId)).expect(403);
  await confirm(randomUUID()).expect(404);
  await confirm('invalid').expect(400);
  const expired = await preview();
  await admin.query(
    "UPDATE crm_entries.booking_cancellation_requests SET expires_at = created_at + interval '1 microsecond' WHERE company_id = $1 AND job_id = $2 AND id = $3",
    [companyId, entryId, expired.requestId],
  );
  await confirm(expired.requestId).expect(409);

  const first = await preview();
  const second = await preview();
  assert.equal(first.eventId, booking.eventId);
  assert.equal(first.eventRevision, calendarFixture.revision.etag);
  assert.equal(first.start, booking.start);
  assert.equal(first.end, booking.end);
  assert.ok(Date.parse(first.expiresAt) > Date.now());
  assert.equal((await getRow(first.requestId)).confirmed_at, null);
  await confirm(first.requestId, ownerToken, requests(unrelatedEntryId)).expect(
    404,
  );

  const secondOwner = randomUUID();
  const subject = 'calendar-other-owner';
  await admin.query('INSERT INTO crm_access.users (id) VALUES ($1)', [
    secondOwner,
  ]);
  await admin.query('INSERT INTO crm_access.identities VALUES ($1, $2, $3)', [
    scope.issuer,
    subject,
    secondOwner,
  ]);
  await admin.query(
    "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'owner')",
    [companyId, secondOwner],
  );
  await confirm(first.requestId, await issueToken(subject)).expect(404);

  await admin.query(
    'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
    [companyId, ownerId],
  );
  await confirm(first.requestId).expect(403);
  await admin.query(
    'UPDATE crm_access.memberships SET revoked_at = NULL WHERE company_id = $1 AND user_id = $2',
    [companyId, ownerId],
  );

  await admin.query(
    `INSERT INTO crm_crew.history (company_id, id, employee_id, job_id, hours_worked, status, legacy_record)
     SELECT company_id, 'confirmation-crew-fixture', id, $2, 0, 'scheduled', '{}'::jsonb
     FROM crm_crew.roster WHERE company_id = $1 ORDER BY id LIMIT 1`,
    [companyId, entryId],
  );
  await confirm(first.requestId).expect(409);
  await admin.query(
    "DELETE FROM crm_crew.history WHERE company_id = $1 AND id = 'confirmation-crew-fixture'",
    [companyId],
  );

  const expiresInFlight = await preview();
  calendarFixture.beforeReply = () =>
    admin.query(
      "UPDATE crm_entries.booking_cancellation_requests SET expires_at = created_at + interval '1 microsecond' WHERE company_id = $1 AND job_id = $2 AND id = $3",
      [companyId, entryId, expiresInFlight.requestId],
    );
  try {
    await confirm(expiresInFlight.requestId).expect(409);
    assert.equal((await getRow(expiresInFlight.requestId)).confirmed_at, null);
  } finally {
    calendarFixture.beforeReply = null;
  }

  const revision = calendarFixture.revision;
  for (const changed of [
    { ...revision, etag: 'new-version' },
    { ...revision, calendarId: 'other-calendar' },
  ]) {
    calendarFixture.revision = changed;
    await confirm(first.requestId).expect(409);
    assert.equal((await getRow(first.requestId)).confirmed_at, null);
  }
  calendarFixture.revision = revision;

  calendarFixture.error = new BadGatewayException('Mock Google outage');
  try {
    await post(requests()).expect(502);
    await confirm(first.requestId).expect(502);
    assert.equal((await getRow(first.requestId)).confirmed_at, null);
  } finally {
    calendarFixture.error = null;
  }

  calendarFixture.beforeReply = () =>
    setBooking({ ...booking, eventId: 'replacement-event' });
  try {
    await confirm(first.requestId).expect(409);
    assert.equal((await getRow(first.requestId)).confirmed_at, null);
  } finally {
    calendarFixture.beforeReply = null;
    await setBooking(booking);
  }

  await admin.query(
    'CREATE TRIGGER reject_fixture_confirmation BEFORE UPDATE ON crm_entries.booking_cancellation_requests FOR EACH ROW EXECUTE FUNCTION crm_entries.reject_fixture_job()',
  );
  try {
    await confirm(first.requestId).expect(500);
    assert.equal((await getRow(first.requestId)).confirmed_at, null);
  } finally {
    await admin.query(
      'DROP TRIGGER reject_fixture_confirmation ON crm_entries.booking_cancellation_requests',
    );
  }

  const replies = await Promise.all([
    confirm(first.requestId),
    confirm(first.requestId),
  ]);
  assert.deepEqual(
    replies.map(({ status }) => status),
    [200, 200],
  );
  assert.deepEqual(replies[0].body, replies[1].body);
  assert.equal(replies[0].body.status, 'confirmed');
  assert.equal(
    replies[0].body.confirmedAt,
    (await getRow(first.requestId)).confirmed_at.toISOString(),
  );
  await confirm(second.requestId).expect(409);
  calendarFixture.error = new BadGatewayException('Mock Google outage');
  try {
    await confirm(first.requestId).expect(200, replies[0].body);
  } finally {
    calendarFixture.error = null;
  }
  const current = await admin.query(
    'SELECT calendar FROM crm_entries.jobs WHERE company_id = $1 AND opportunity_id = $2',
    [companyId, entryId],
  );
  assert.deepEqual(current.rows, [{ calendar: booking }]);

  const execute = (id, token, path = requests()) =>
    post(`${path}/${id}/execute`, token);
  const execution = async () =>
    (
      await admin.query(
        'SELECT started_at, completed_at FROM crm_entries.booking_cancellation_executions WHERE company_id = $1 AND job_id = $2 AND request_id = $3',
        [companyId, entryId, first.requestId],
      )
    ).rows[0];
  await execute(first.requestId).expect(503);
  assert.equal(calendarFixture.deletions.length, 0);
  assert.equal(await execution(), undefined);
  calendarFixture.deleteEnabled = true;
  await execute(second.requestId).expect(409);
  await execute(first.requestId, null).expect(401);
  await execute(first.requestId, ownerToken, requests(unrelatedEntryId)).expect(
    404,
  );

  calendarFixture.revision = { ...revision, etag: 'replaced' };
  await execute(first.requestId).expect(409);
  assert.equal(await execution(), undefined);
  assert.equal(calendarFixture.deletions.length, 0);
  calendarFixture.revision = revision;

  calendarFixture.deleteError = new BadGatewayException('Mock delete timeout');
  await execute(first.requestId).expect(502);
  assert.ok((await execution()).started_at);
  assert.equal((await execution()).completed_at, null);
  const pending = await admin.query(
    'SELECT calendar FROM crm_entries.jobs WHERE company_id = $1 AND opportunity_id = $2',
    [companyId, entryId],
  );
  assert.deepEqual(pending.rows, [{ calendar: booking }]);
  assert.equal(calendarFixture.deletions.length, 1);
  calendarFixture.deleteError = new ConflictException('Mock stale event');
  await execute(first.requestId).expect(409);
  assert.equal((await execution()).completed_at, null);
  calendarFixture.deleteError = null;

  await admin.query(
    'CREATE TRIGGER reject_fixture_local_clear BEFORE UPDATE OF calendar ON crm_entries.jobs FOR EACH ROW EXECUTE FUNCTION crm_entries.reject_fixture_job()',
  );
  try {
    await execute(first.requestId).expect(500);
    assert.equal((await execution()).completed_at, null);
    const retained = await admin.query(
      'SELECT calendar FROM crm_entries.jobs WHERE company_id = $1 AND opportunity_id = $2',
      [companyId, entryId],
    );
    assert.deepEqual(retained.rows, [{ calendar: booking }]);
  } finally {
    await admin.query(
      'DROP TRIGGER reject_fixture_local_clear ON crm_entries.jobs',
    );
  }

  const retried = await Promise.all([
    execute(first.requestId),
    execute(first.requestId),
  ]);
  assert.deepEqual(
    retried.map(({ status }) => status),
    [200, 200],
  );
  assert.deepEqual(retried[0].body, retried[1].body);
  assert.equal(retried[0].body.status, 'cancelled');
  assert.equal(calendarFixture.deletions.length, 4);
  assert.ok(
    calendarFixture.deletions.every(
      ([company, target]) =>
        company === companyId &&
        target.eventId === booking.eventId &&
        target.calendarId === revision.calendarId &&
        target.etag === revision.etag,
    ),
  );
  const cleared = await admin.query(
    'SELECT calendar FROM crm_entries.jobs WHERE company_id = $1 AND opportunity_id = $2',
    [companyId, entryId],
  );
  assert.deepEqual(cleared.rows, [{ calendar: null }]);
}

module.exports = { verifyBookingConfirmation };

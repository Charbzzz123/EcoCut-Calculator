const assert = require('node:assert/strict');
const request = require('supertest');

async function verifyLocalCalendar({
  app,
  admin,
  companyId,
  otherCompanyId,
  ownerId,
  ownerToken,
  unknownToken,
  createJob,
  calendarRequests,
}) {
  const range = {
    timeMin: '2099-06-10T14:00:00Z',
    timeMax: '2099-06-10T16:00:00Z',
  };
  const bookedWindow = {
    start: '2099-06-10T15:00:00.000Z',
    end: '2099-06-10T16:00:00.000Z',
  };
  const list = (company = companyId, token = ownerToken) => {
    const call = request(app.getHttpServer()).get(
      `/calendar/postgres/companies/${company}/local-bookings`,
    );
    return token ? call.auth(token, { type: 'bearer' }) : call;
  };
  const seed = async (company, calendar) => {
    const id = await createJob(company);
    await admin.query(
      'UPDATE crm_entries.jobs SET calendar = $3 WHERE company_id = $1 AND opportunity_id = $2',
      [company, id, calendar],
    );
    return id;
  };

  const providerCallCount = calendarRequests.length;
  await list(companyId, null).query(range).expect(401);
  await list(companyId, unknownToken).query(range).expect(403);
  await list()
    .query({ ...range, timeMax: range.timeMin })
    .expect(400);
  await list()
    .query({ ...range, timeMax: '2099-12-01T00:00:00Z' })
    .expect(400);
  const repeatedRange = new URLSearchParams(range);
  repeatedRange.append('timeMin', range.timeMin);
  await list().query(repeatedRange.toString()).expect(400);
  await list()
    .query({ ...range, limit: 101 })
    .expect(400);
  await list()
    .query({ ...range, after: '' })
    .expect(400);
  await list().query(range).expect(200, { records: [], nextCursor: null });

  const entryId = await createJob(companyId);
  const booking = `/entries/postgres/companies/${companyId}/${entryId}/calendar`;
  const { revision } = (
    await request(app.getHttpServer())
      .get(booking)
      .auth(ownerToken, { type: 'bearer' })
      .expect(200)
  ).body;
  await request(app.getHttpServer())
    .put(booking)
    .auth(ownerToken, { type: 'bearer' })
    .send({ ...bookedWindow, expectedRevision: revision })
    .expect(200);
  const importedId = await seed(companyId, {
    start: '2099-06-10T09:00:00-04:00',
    end: '2099-06-10T13:00:00-04:00',
  });
  for (const calendar of [
    { start: '2099-06-10T13:00:00Z', end: range.timeMin },
    { start: range.timeMax, end: '2099-06-10T17:00:00Z' },
    { ...bookedWindow, eventId: 'provider-fixture' },
    { ...bookedWindow, end: '2099-02-29T16:00:00Z' },
    { ...bookedWindow, start: '2099-06-10T15:00:00' },
    { start: bookedWindow.end, end: bookedWindow.start },
    null,
  ]) {
    await seed(companyId, calendar);
  }
  const otherId = await seed(otherCompanyId, bookedWindow);
  await list(otherCompanyId)
    .query(range)
    .expect(200, {
      records: [{ entryId: otherId, ...bookedWindow, revision: '1' }],
      nextCursor: null,
    });
  const expected = [
    { entryId, ...bookedWindow, revision: '1' },
    {
      entryId: importedId,
      start: '2099-06-10T13:00:00.000Z',
      end: '2099-06-10T17:00:00.000Z',
      revision: '1',
    },
  ].sort((left, right) => left.entryId.localeCompare(right.entryId));
  await list()
    .query({ ...range, limit: 1 })
    .expect(200, {
      records: expected.slice(0, 1),
      nextCursor: expected[0].entryId,
    });
  await list()
    .query({ ...range, limit: 1, after: expected[0].entryId })
    .expect(200, {
      records: expected.slice(1),
      nextCursor: null,
    });
  await list()
    .query({ ...range, after: expected[1].entryId })
    .expect(200, {
      records: [],
      nextCursor: null,
    });
  await request(app.getHttpServer())
    .delete(booking)
    .auth(ownerToken, { type: 'bearer' })
    .query({ expectedRevision: '1' })
    .expect(200);
  await list()
    .query(range)
    .expect(200, {
      records: expected.filter((record) => record.entryId === importedId),
      nextCursor: null,
    });

  // Exercise an independent accepted job without changing the list fixtures above.
  const moveId = await createJob(companyId);
  const movePath = `/entries/postgres/companies/${companyId}/${moveId}/calendar`;
  const readMove = () =>
    request(app.getHttpServer())
      .get(movePath)
      .auth(ownerToken, { type: 'bearer' });
  const initial = (await readMove().expect(200)).body;
  const original = {
    start: '2099-07-10T15:00:00.000Z',
    end: '2099-07-10T16:00:00.000Z',
  };
  const revised = {
    start: '2099-07-11T15:00:00.000Z',
    end: '2099-07-11T16:00:00.000Z',
  };
  await request(app.getHttpServer())
    .put(movePath)
    .auth(ownerToken, { type: 'bearer' })
    .send({ ...original, expectedRevision: initial.revision })
    .expect(200);
  const booked = (await readMove().expect(200)).body;
  const move = (window, revision) =>
    request(app.getHttpServer())
      .patch(movePath)
      .auth(ownerToken, { type: 'bearer' })
      .send({ ...window, expectedRevision: revision });
  await admin.query(
    'CREATE TRIGGER reject_fixture_move BEFORE UPDATE OF calendar ON crm_entries.jobs FOR EACH ROW EXECUTE FUNCTION crm_entries.reject_fixture_job()',
  );
  try {
    await move(revised, booked.revision).expect(500);
    await readMove().expect(200, booked);
  } finally {
    await admin.query('DROP TRIGGER reject_fixture_move ON crm_entries.jobs');
  }
  const retries = await Promise.all([
    move(revised, booked.revision),
    move(revised, booked.revision),
  ]);
  assert.deepEqual(
    retries.map(({ status }) => status),
    [200, 200],
  );
  assert.deepEqual(retries[0].body, retries[1].body);
  await move(original, booked.revision).expect(409);
  await readMove().expect(200, retries[0].body);
  const persisted = await admin.query(
    'SELECT calendar, calendar_revision::text AS revision FROM crm_entries.jobs WHERE company_id = $1 AND opportunity_id = $2',
    [companyId, moveId],
  );
  assert.deepEqual(persisted.rows, [
    { calendar: revised, revision: retries[0].body.revision },
  ]);

  await admin.query(
    'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
    [otherCompanyId, ownerId],
  );
  await list(otherCompanyId).query(range).expect(403);
  assert.equal(calendarRequests.length, providerCallCount);
}

module.exports = { verifyLocalCalendar };

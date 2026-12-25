const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
async function verifyClientFilters({
  app,
  scope,
  ownerToken,
  unknownToken,
  otherCompanyId,
}) {
  const company = scope.companyId;
  const call = (method, path) =>
    request(app.getHttpServer())
      [method](path)
      .auth(ownerToken, { type: 'bearer' });
  const entries = '/entries/postgres/companies/' + company;
  const clients = '/clients/postgres/companies/' + company;
  const create = async (firstName, variant, jobType) => {
    const body = {
      variant,
      form: {
        firstName,
        lastName: 'Filterproof',
        address: firstName + ' Synthetic Street',
        phone: firstName === 'FilterLead' ? '5145550198' : '5145550199',
        email: firstName + '@example.test',
        jobType,
        jobValue: '125.00',
      },
      hedges: {},
    };
    return (
      await call('post', entries)
        .set('Idempotency-Key', randomUUID())
        .send(body)
        .expect(201)
    ).body;
  };
  const lead = await create('FilterLead', 'warm-lead', 'Hedge trimming');
  const customer = await create('FilterCustomer', 'customer', 'Lawn mowing');
  for (const query of [
    'toSchedule=yes',
    'toSchedule=1&salesStatus=open',
    'toSchedule=1&toSchedule=1',
  ])
    await call('get', entries + '?' + query).expect(400);
  await call(
    'get',
    entries + '/' + customer.id + '?includeBookingRevision=no',
  ).expect(400);
  await request(app.getHttpServer())
    .get(entries + '?toSchedule=1')
    .auth(unknownToken, { type: 'bearer' })
    .expect(403);
  await call(
    'get',
    '/entries/postgres/companies/' +
      otherCompanyId +
      '/' +
      customer.id +
      '?includeBookingRevision=1',
  ).expect(403);
  const get = async (query) =>
    (await call('get', clients + '?' + new URLSearchParams(query)).expect(200))
      .body;
  const all = await get({ q: 'Filterproof', limit: '1' });
  assert.equal(all.total, 2);
  assert.ok(all.nextCursor);
  const next = await get({
    q: 'Filterproof',
    limit: '1',
    after: all.nextCursor,
  });
  assert.equal(next.total, 2);
  assert.notEqual(next.records[0].clientId, all.records[0].clientId);
  const ids = (page) => page.records.map((x) => x.clientId);
  assert.deepEqual(
    ids(await get({ q: 'Filterproof', relationship: 'lead', open: '1' })),
    [lead.clientId],
  );
  assert.deepEqual(
    ids(
      await get({
        q: 'Filterproof',
        relationship: 'customer',
        schedule: '1',
        service: 'mowing',
      }),
    ),
    [customer.clientId],
  );
  assert.equal(
    (await get({ q: 'Filterproof', relationship: 'inactive' })).total,
    0,
  );
  assert.equal(
    (await get({ q: 'Filterproof', open: '1', schedule: '1' })).total,
    0,
  );
  assert.equal((await get({ q: 'Filterproof', service: '%' })).total, 0);
  for (const query of [
    'relationship=bad',
    'open=0',
    'schedule=yes',
    'service=' + 'x'.repeat(101),
    'relationship=lead&relationship=customer',
  ])
    await call('get', clients + '?' + query).expect(400);
  await request(app.getHttpServer())
    .get(clients + '?relationship=lead')
    .auth(unknownToken, { type: 'bearer' })
    .expect(403);
}
module.exports = { verifyClientFilters };

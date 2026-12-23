const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
async function verifyDashboard({ app, scope, ownerToken, unknownToken }) {
  const company = scope.companyId;
  const call = (method, path, token = ownerToken) =>
    request(app.getHttpServer())[method](path).auth(token, { type: 'bearer' });
  const path = '/dashboard/postgres/companies/' + company;
  const read = async () => (await call('get', path).expect(200)).body;
  await call('get', path, unknownToken).expect(403);
  const before = await read();
  const entries = '/entries/postgres/companies/' + company;
  const create = (variant, name) =>
    call('post', entries)
      .set('Idempotency-Key', randomUUID())
      .send({
        variant,
        form: {
          firstName: name,
          lastName: 'Dashboard',
          address: name + ' Synthetic Street',
          phone: name === 'Open' ? '5145550111' : '5145550112',
          email: name + '@example.test',
          jobType: 'Trim',
          jobValue: '100.00',
        },
        hedges: {},
      })
      .expect(201);
  await create('warm-lead', 'Open');
  await create('customer', 'Scheduled');
  const inv = '/inventory/postgres/companies/' + company;
  const category = (
    await call('post', inv + '/categories')
      .send({
        requestId: randomUUID(),
        data: { name: 'Dashboard supplies', archived: false },
      })
      .expect(201)
  ).body;
  const item = (
    await call('post', inv + '/items')
      .send({
        requestId: randomUUID(),
        data: {
          name: 'Dashboard stock',
          tag: '',
          categoryId: category.id,
          tracking: 'quantity',
          status: 'active',
        },
      })
      .expect(201)
  ).body;
  const stock = inv + '/stock/' + item.id + '/commands';
  await call('post', stock)
    .send({ id: randomUUID(), kind: 'setup', unit: 'each', minimum: 2000 })
    .expect(201);
  await call('post', stock)
    .send({
      id: randomUUID(),
      kind: 'opening',
      quantity: 1000,
      effectiveOn: '2026-01-01',
      reason: 'Count',
    })
    .expect(201);
  const after = await read();
  assert.deepEqual(
    { open: after.open, schedule: after.schedule, lowStock: after.lowStock },
    {
      open: before.open + 1,
      schedule: before.schedule + 1,
      lowStock: before.lowStock + 1,
    },
  );
}
module.exports = { verifyDashboard };

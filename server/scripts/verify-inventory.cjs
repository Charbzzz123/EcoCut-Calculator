const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
const { Pool } = require('pg');
const {
  withOwnerCompanyTransaction,
} = require('../src/postgres/company-transaction.ts');
const {
  withSyntheticPostgresRestore,
} = require('./synthetic-postgres-restore.cjs');

async function verifyInventory({
  app,
  admin,
  pool,
  scope,
  otherCompanyId,
  ownerToken,
  unknownToken,
  control,
  source,
  runtimeUrl,
  restoreBin,
}) {
  const base = '/inventory/postgres/companies/' + scope.companyId;
  const call = (method, path, token = ownerToken) =>
    request(app.getHttpServer())
      [method](base + path)
      .auth(token, { type: 'bearer' });
  const category = {
    requestId: randomUUID(),
    data: { name: 'Mowers', archived: false },
  };
  const cat = (await call('post', '/categories').send(category).expect(201))
    .body;
  await call('post', '/categories').send(category).expect(201);
  await call('post', '/categories')
    .send({ ...category, data: { ...category.data, name: 'Changed' } })
    .expect(409);
  await call('post', '/categories')
    .send({
      requestId: randomUUID(),
      data: { name: ' mowers ', archived: false },
    })
    .expect(409);
  const employee = (
    await admin.query(
      "SELECT id FROM crm_crew.roster WHERE company_id=$1 AND status='active' ORDER BY id LIMIT 1",
      [scope.companyId],
    )
  ).rows[0];
  assert.ok(employee);
  const input = {
    requestId: randomUUID(),
    data: {
      name: 'Riding mower',
      tag: '',
      categoryId: cat.id,
      tracking: 'individual',
      status: 'active',
      manufacturedOn: '2020-01-01',
      acquiredOn: '2021-01-01',
      employeeId: employee.id,
      serial: null,
      location: 'Shop',
      model: null,
      warrantyUntil: null,
      notes: null,
    },
  };
  const item = (await call('post', '/items').send(input).expect(201)).body;
  assert.equal(item.tag, 'EQ-' + input.requestId.toUpperCase());
  assert.equal(item.employeeId, employee.id);
  await call('post', '/items').send(input).expect(201);
  await call('post', '/items')
    .send({
      ...input,
      requestId: randomUUID(),
      data: { ...input.data, tag: item.tag },
    })
    .expect(409);
  await call('get', '/items', unknownToken).expect(403);
  await request(app.getHttpServer())
    .get('/inventory/postgres/companies/' + otherCompanyId + '/items')
    .auth(ownerToken, { type: 'bearer' })
    .expect(403);
  await call('post', '/items')
    .send({
      ...input,
      requestId: randomUUID(),
      data: { ...input.data, categoryId: randomUUID() },
    })
    .expect(400);
  const change = {
    requestId: randomUUID(),
    revision: 1,
    data: { ...input.data, tag: item.tag, status: 'retired' },
    reason: 'Worn out',
  };
  const responses = await Promise.all([
    call('patch', '/items/' + item.id).send(change),
    call('patch', '/items/' + item.id).send({
      ...change,
      requestId: randomUUID(),
    }),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const successful =
    responses[0].status === 200 ? change : { ...change, requestId: null };
  if (successful.requestId)
    await call('patch', '/items/' + item.id)
      .send(successful)
      .expect(200);
  const history = (
    await call('get', '/items/' + item.id + '/history').expect(200)
  ).body;
  assert.equal(history.length, 2);
  assert.equal(history[1].reason, 'Worn out');
  const retired = (await call('get', '/items?status=retired').expect(200)).body;
  assert.ok(retired.records.some((r) => r.id === item.id));
  const unassigned = (await call('get', '/items?unassigned=true').expect(200))
    .body;
  assert.ok(!unassigned.records.some((r) => r.id === item.id));
  await call('patch', '/items/' + item.id)
    .send({
      ...change,
      requestId: randomUUID(),
      revision: 2,
      reason: null,
      data: { ...change.data, status: 'sold' },
    })
    .expect(400);
  await call('patch', '/categories/' + cat.id)
    .send({
      requestId: randomUUID(),
      revision: 1,
      data: { name: 'Mowers', archived: true },
    })
    .expect(200);
  await call('post', '/items')
    .send({ ...input, requestId: randomUUID() })
    .expect(400);
  await assert.rejects(
    withOwnerCompanyTransaction(pool, scope, 'write', (c) =>
      c.query('DELETE FROM crm_inventory.events'),
    ),
    { code: '42501' },
  );
  if (restoreBin)
    await withSyntheticPostgresRestore(
      control,
      source,
      restoreBin,
      async (restored) => {
        const url = new URL(runtimeUrl);
        url.pathname = restored.pathname;
        const restoredPool = new Pool({ connectionString: url.href, max: 1 });
        try {
          const rows = await withOwnerCompanyTransaction(
            restoredPool,
            scope,
            'read',
            async (c) =>
              (
                await c.query(
                  "SELECT revision,reason FROM crm_inventory.events WHERE company_id=$1 AND entity_kind='item' AND entity_id=$2 ORDER BY revision",
                  [scope.companyId, item.id],
                )
              ).rows,
          );
          assert.deepEqual(rows, [
            { revision: 1, reason: null },
            { revision: 2, reason: 'Worn out' },
          ]);
          assert.equal(
            (await restoredPool.query('SELECT * FROM crm_inventory.items'))
              .rowCount,
            0,
          );
        } finally {
          await restoredPool.end();
        }
      },
    );
}
module.exports = { verifyInventory };

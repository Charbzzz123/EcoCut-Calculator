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
async function verifyEquipmentLifecycle({
  app,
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
  const inv = '/inventory/postgres/companies/' + scope.companyId,
    fin = '/finance/postgres/companies/' + scope.companyId;
  const call = (m, path, token = ownerToken) =>
    request(app.getHttpServer())[m](path).auth(token, { type: 'bearer' });
  const category = (
    await call('post', inv + '/categories')
      .send({
        requestId: randomUUID(),
        data: { name: 'Lifecycle tools', archived: false },
      })
      .expect(201)
  ).body;
  const item = (
    await call('post', inv + '/items')
      .send({
        requestId: randomUUID(),
        data: {
          name: 'Lifecycle mower',
          tag: '',
          categoryId: category.id,
          tracking: 'individual',
          status: 'active',
        },
      })
      .expect(201)
  ).body;
  const cat = randomUUID();
  await call('post', fin + '/expenses/commands')
    .send({ id: cat, kind: 'category', data: { name: 'Lifecycle costs' } })
    .expect(201);
  const account = randomUUID();
  await call('post', fin + '/accounts')
    .send({
      id: account,
      name: 'Lifecycle bank',
      kind: 'bank',
      openingCents: 50000,
      openingOn: '2026-01-01',
    })
    .expect(201);
  const root = inv + '/lifecycle/' + item.id;
  const command = (kind, data, expense) => ({
    id: randomUUID(),
    kind,
    data,
    ...(expense ? { expense } : {}),
  });
  const post = (b) => call('post', root + '/commands').send(b);
  const purchase = command(
    'work',
    {
      kind: 'purchase',
      workedOn: '2026-05-01',
      description: 'Mower purchase',
      nextDue: '2026-06-01',
    },
    {
      categoryId: cat,
      supplier: 'Tool shop',
      description: 'Mower purchase',
      dueOn: '2026-05-01',
      cents: 20000,
      accountId: account,
      effectiveOn: '2026-05-01',
    },
  );
  await post(purchase).expect(201);
  await post(purchase).expect(201);
  await post({
    ...purchase,
    data: { ...purchase.data, description: 'Changed' },
  }).expect(409);
  await post(
    command('work', {
      kind: 'repair',
      workedOn: '2026-05-02',
      description: 'Duplicate',
      expenseId: purchase.id,
    }),
  ).expect(409);
  const undo = command('reverse-work', {
    targetId: purchase.id,
    effectiveOn: '2026-05-03',
    reason: 'Correct description',
  });
  await post(undo).expect(201);
  await post(undo).expect(201);
  const corrected = command('work', {
    kind: 'purchase',
    workedOn: '2026-05-01',
    description: 'Corrected purchase',
    expenseId: purchase.id,
  });
  await post(corrected).expect(201);
  const service = command('work', {
    kind: 'service',
    workedOn: '2026-05-04',
    description: 'Free warranty service',
    nextDue: '2026-05-10',
    downtimeStart: '2026-05-03',
    downtimeEnd: '2026-05-04',
  });
  await post(service).expect(201);
  await post(
    command('work', {
      kind: 'repair',
      workedOn: '2026-05-04',
      description: 'Bad dates',
      downtimeStart: '2026-05-05',
      downtimeEnd: '2026-05-01',
    }),
  ).expect(400);
  const invoice = randomUUID();
  await call('post', fin + '/expenses/commands')
    .send({
      id: invoice,
      kind: 'bill',
      data: {
        categoryId: cat,
        supplier: 'Tool shop',
        description: 'Mower repair',
        dueOn: '2026-05-04',
        cents: 3500,
        accountId: account,
        effectiveOn: '2026-05-04',
      },
    })
    .expect(201);
  const repair = command('work', {
    expenseId: invoice,
    kind: 'repair',
    workedOn: '2026-05-04',
    description: 'Open repair',
    downtimeStart: '2026-05-04',
  });
  await post(repair).expect(201);
  await post(repair).expect(201);
  await post({ ...repair, id: randomUUID() }).expect(409);
  const complete = command('complete-work', {
    targetId: repair.id,
    completedOn: '2026-05-05',
  });
  await post(complete).expect(201);
  await post(complete).expect(201);
  let state = (await call('get', root).expect(200)).body;
  assert.equal(
    state.work.filter((w) => w.expenseId === purchase.id && !w.reversalId)
      .length,
    1,
  );
  assert.equal(state.work.find((w) => w.id === service.id).cents, null);
  assert.equal(state.work.find((w) => w.id === repair.id).expenseId, invoice);
  assert.equal(Number(state.work.find((w) => w.id === repair.id).cents), 3500);
  let due = (
    await call('get', inv + '/lifecycle/due?on=2026-05-05').expect(200)
  ).body;
  assert.ok(due.some((x) => x.id === item.id));
  const sale = command('sale', {
    soldOn: '2026-05-06',
    cents: 12000,
    reference: 'S-1',
  });
  await post(sale).expect(201);
  await post(sale).expect(201);
  state = (await call('get', root).expect(200)).body;
  assert.equal(state.item.status, 'sold');
  assert.equal(state.sales[0].receivedCents, '0');
  due = (await call('get', inv + '/lifecycle/due?on=2026-05-05').expect(200))
    .body;
  assert.ok(!due.some((x) => x.id === item.id));
  const receipt = command('receipt', {
    saleId: sale.id,
    accountId: account,
    cents: 5000,
    effectiveOn: '2026-05-07',
    method: 'e-transfer',
  });
  await post(receipt).expect(201);
  await post(receipt).expect(201);
  await post(command('receipt', { ...receipt.data, cents: 8000 })).expect(409);
  await post(
    command('cancel-sale', {
      saleId: sale.id,
      effectiveOn: '2026-05-08',
      reason: 'Wrong sale',
    }),
  ).expect(409);
  await post(
    command('reverse-receipt', {
      saleId: sale.id,
      targetId: receipt.id,
      effectiveOn: '2026-05-08',
      reason: 'Wrong receipt',
    }),
  ).expect(201);
  await post(
    command('cancel-sale', {
      saleId: sale.id,
      effectiveOn: '2026-05-09',
      reason: 'Wrong sale',
    }),
  ).expect(201);
  state = (await call('get', root).expect(200)).body;
  assert.equal(state.item.status, 'active');
  assert.equal(state.sales[0].receivedCents, '0');
  const activity = (
    await call(
      'get',
      fin + '/cash-activity?from=2026-05-01&to=2026-05-09',
    ).expect(200)
  ).body;
  assert.equal(activity.records.filter((x) => x.id === purchase.id).length, 1);
  assert.deepEqual(
    activity.records.filter((x) => x.id === invoice).map((x) => x.cents),
    ['-3500'],
  );
  const day = (await call('get', fin + '/cash?on=2026-05-07').expect(200)).body;
  assert.equal(day.totals.receipts, '0');
  assert.equal(day.totals.proceeds, '5000');
  assert.equal(activity.records.find((x) => x.id === receipt.id).cents, '5000');
  await call('get', root, unknownToken).expect(403);
  await call('get', root.replace(scope.companyId, otherCompanyId)).expect(403);
  await assert.rejects(
    withOwnerCompanyTransaction(pool, scope, 'write', (c) =>
      c.query('DELETE FROM crm_inventory.asset_work'),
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
        const p = new Pool({ connectionString: url.href, max: 1 });
        try {
          const rows = await withOwnerCompanyTransaction(
            p,
            scope,
            'read',
            async (c) =>
              (
                await c.query(
                  'SELECT count(*)::int AS n FROM crm_inventory.asset_work WHERE company_id=$1 AND item_id=$2',
                  [scope.companyId, item.id],
                )
              ).rows,
          );
          assert.equal(rows[0].n, 4);
          assert.equal(
            (await p.query('SELECT * FROM crm_inventory.asset_work')).rowCount,
            0,
          );
        } finally {
          await p.end();
        }
      },
    );
}
module.exports = { verifyEquipmentLifecycle };

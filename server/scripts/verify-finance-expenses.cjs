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

async function verifyFinanceExpenses({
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
  const root = '/finance/postgres/companies/' + scope.companyId;
  const call = (method, path, token = ownerToken) =>
    request(app.getHttpServer())
      [method](root + path)
      .auth(token, { type: 'bearer' });
  const command = (kind, data, id = randomUUID()) => ({ id, kind, data });
  const post = (cmd) => call('post', '/expenses/commands').send(cmd);
  const category = command('category', { name: 'Communications' });
  await post(category).expect(201);
  await post(category).expect(201);
  await post({ ...category, data: { name: 'Changed' } }).expect(409);
  await post(command('category', { name: ' communications ' })).expect(409);
  await call('get', '/expenses', unknownToken).expect(403);
  await request(app.getHttpServer())
    .get('/finance/postgres/companies/' + otherCompanyId + '/expenses')
    .auth(ownerToken, { type: 'bearer' })
    .expect(403);
  const account = randomUUID();
  await call('post', '/accounts')
    .send({
      id: account,
      name: 'Expense bank',
      kind: 'bank',
      openingCents: 100000,
      openingOn: '2026-01-01',
    })
    .expect(201);
  const inv = '/inventory/postgres/companies/' + scope.companyId;
  const invPost = (path, data) =>
    request(app.getHttpServer())
      .post(inv + path)
      .auth(ownerToken, { type: 'bearer' })
      .send(data);
  const cat = (
    await invPost('/categories', {
      requestId: randomUUID(),
      data: { name: 'Expense assets', archived: false },
    }).expect(201)
  ).body;
  const item = (
    await invPost('/items', {
      requestId: randomUUID(),
      data: {
        name: 'Expense mower',
        tag: '',
        categoryId: cat.id,
        tracking: 'individual',
        status: 'active',
      },
    }).expect(201)
  ).body;
  const bill = command('bill', {
    categoryId: category.id,
    supplier: 'Quo',
    description: 'Messaging',
    reference: 'Q-1',
    dueOn: '2026-02-01',
    cents: 4000,
    assetId: item.id,
    provider: 'quo',
    invoice: 'INV-1',
    estimateCents: 3500,
  });
  await post(bill).expect(201);
  await post(bill).expect(201);
  await post(command('bill', { ...bill.data, reference: 'Q-2' })).expect(409);
  await post(
    command('bill', {
      ...bill.data,
      provider: null,
      invoice: null,
      estimateCents: null,
      assetId: randomUUID(),
      reference: 'Q-3',
    }),
  ).expect(400);
  const payment = command('payment', {
    billId: bill.id,
    accountId: account,
    cents: 1500,
    method: 'e-transfer',
    effectiveOn: '2026-01-10',
  });
  await post(payment).expect(201);
  await post(payment).expect(201);
  const competing = await Promise.all(
    [1, 2].map(() =>
      post(command('payment', { ...payment.data, cents: 2000 })),
    ),
  );
  assert.deepEqual(competing.map((r) => r.status).sort(), [201, 409]);
  let register = (await call('get', '/expenses').expect(200)).body;
  let found = register.bills.find((b) => b.id === bill.id);
  assert.equal(found.remainingCents, '500');
  assert.equal(found.estimateCents, '3500');
  const reverse = command('reversal', {
    billId: bill.id,
    targetId: payment.id,
    effectiveOn: '2026-01-11',
    note: 'Wrong payment',
  });
  await post(reverse).expect(201);
  await post(reverse).expect(201);
  await post(command('reversal', reverse.data)).expect(409);
  const paid = command('bill', {
    categoryId: category.id,
    supplier: 'Hosting',
    description: 'Monthly hosting',
    dueOn: '2026-01-12',
    cents: 700,
    accountId: account,
    effectiveOn: '2026-01-12',
    provider: 'hosting',
    invoice: 'H-1',
    estimateCents: 650,
  });
  await post(paid).expect(201);
  register = (await call('get', '/expenses').expect(200)).body;
  found = register.bills.find((b) => b.id === bill.id);
  assert.equal(found.remainingCents, '2000');
  assert.equal(found.history.length, 3);
  assert.equal(
    register.bills.find((b) => b.id === paid.id).remainingCents,
    '0',
  );
  const cash = (
    await call('get', '/cash-activity?from=2026-01-01&to=2026-01-31').expect(
      200,
    )
  ).body;
  assert.equal(cash.records.find(r=>r.id===payment.id).method,'e-transfer');
  const ids = new Set([payment.id, reverse.id, paid.id]);
  assert.equal(cash.records.filter((r) => ids.has(r.id)).length, 3);
  assert.equal(
    cash.records
      .filter((r) => r.accountId === account)
      .reduce((s, r) => s + Number(r.cents), 0),
    -2700,
  );
  await assert.rejects(
    withOwnerCompanyTransaction(pool, scope, 'write', (c) =>
      c.query('DELETE FROM crm_finance.bills'),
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
                  "SELECT sum(CASE kind WHEN 'payment' THEN cents ELSE -cents END)::text AS paid FROM crm_finance.bill_settlements WHERE company_id=$1 AND bill_id=$2",
                  [scope.companyId, bill.id],
                )
              ).rows,
          );
          assert.equal(rows[0].paid, '2000');
          assert.equal(
            (await p.query('SELECT * FROM crm_finance.bills')).rowCount,
            0,
          );
        } finally {
          await p.end();
        }
      },
    );
}
module.exports = { verifyFinanceExpenses };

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
async function verifyFinanceCash({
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
  const root = '/finance/postgres/companies/' + scope.companyId;
  const call = (m, p, token = ownerToken) =>
    request(app.getHttpServer())
      [m](root + p)
      .auth(token, { type: 'bearer' });
  const post = (b) => call('post', '/cash/commands').send(b);
  const account = async (name, kind, openingCents) => {
    const id = randomUUID();
    await call('post', '/accounts')
      .send({ id, name, kind, openingCents, openingOn: '2026-01-01' })
      .expect(201);
    return id;
  };
  const cash = await account('FIN13 cash', 'cash', 10000),
    bank = await account('FIN13 bank', 'bank', 50000);
  const command = (kind, data) => ({
    id: randomUUID(),
    kind,
    effectiveOn: '2026-04-01',
    ...data,
  });
  const jobs = (await call('get', '/jobs?outstanding=true').expect(200)).body
    .records;
  const contract = jobs.find(
    (j) => j.jobId === 'fin11-synthetic-job',
  ).contractId;
  const split = command('split', {
    contractId: contract,
    tenders: [
      { id: randomUUID(), accountId: cash, cents: 3000, method: 'cash' },
      { id: randomUUID(), accountId: bank, cents: 2000, method: 'e-transfer' },
    ],
  });
  await post(split).expect(201);
  await post(split).expect(201);
  await post({ ...split, note: 'changed' }).expect(409);
  const failed = command('split', {
    contractId: contract,
    tenders: [
      { id: randomUUID(), accountId: cash, cents: 100, method: 'cash' },
      { id: randomUUID(), accountId: bank, cents: 90000, method: 'e-transfer' },
    ],
  });
  await post(failed).expect(409);
  const transfer = command('transfer', {
    fromAccount: cash,
    toAccount: bank,
    cents: 2000,
    note: 'Deposit',
  });
  await post(transfer).expect(201);
  await post(transfer).expect(201);
  await post(
    command('funding', { toAccount: bank, cents: 1000, note: 'Owner funds' }),
  ).expect(201);
  await post(
    command('withdrawal', {
      fromAccount: bank,
      cents: 500,
      note: 'Owner draw',
    }),
  ).expect(201);
  const count = command('count', {
    accountId: cash,
    cents: 10500,
    effectiveOn: '2026-04-02',
    note: 'Short count',
  });
  await post({ ...count, note: null }).expect(400);
  await post(count).expect(201);
  await post(count).expect(201);
  await post(
    command('funding', { toAccount: cash, cents: 100, note: 'Backdated' }),
  ).expect(409);
  await post(
    command('count', {
      accountId: cash,
      cents: 10500,
      effectiveOn: '2026-04-02',
      note: 'Duplicate',
    }),
  ).expect(409);
  const result = (await call('get', '/cash?on=2026-04-02').expect(200)).body;
  assert.equal(
    result.accounts.find((a) => a.id === cash).balanceCents,
    '10500',
  );
  assert.equal(
    result.accounts.find((a) => a.id === bank).balanceCents,
    '54500',
  );
  assert.equal(
    result.counts.find((c) => c.id === count.id).expectedCents,
    '11000',
  );
  const day = (await call('get', '/cash?on=2026-04-01').expect(200)).body;
  assert.equal(day.totals.receipts, '5000');
  assert.equal(day.totals.spending, '0');
  assert.equal(day.activity.find(a=>a.id===split.tenders[0].id).method,'cash');
  assert.equal(day.activity.find(a=>a.id===split.tenders[1].id).method,'e-transfer');
  assert.equal(
    day.activity.filter((a) => split.tenders.some((t) => t.id === a.id)).length,
    2,
  );
  const activity = (
    await call('get', '/cash-activity?from=2026-04-01&to=2026-04-02').expect(
      200,
    )
  ).body;
  assert.equal(
    activity.records.filter((r) => r.id.startsWith(transfer.id)).length,
    2,
  );
  const undo = command('reversal', {
    targetId: transfer.id,
    effectiveOn: '2026-04-03',
    note: 'Wrong deposit',
  });
  await post(undo).expect(201);
  await post(undo).expect(201);
  await post(
    command('reversal', {
      targetId: transfer.id,
      effectiveOn: '2026-04-03',
      note: 'Again',
    }),
  ).expect(409);
  const reversed = (await call('get', '/cash?on=2026-04-03').expect(200)).body;
  assert.equal(
    reversed.accounts.find((a) => a.id === cash).balanceCents,
    '12500',
  );
  assert.equal(
    reversed.accounts.find((a) => a.id === bank).balanceCents,
    '52500',
  );
  await call('get', '/cash', unknownToken).expect(403);
  await request(app.getHttpServer())
    .post('/finance/postgres/companies/' + otherCompanyId + '/cash/commands')
    .auth(ownerToken, { type: 'bearer' })
    .send(transfer)
    .expect(403);
  await assert.rejects(
    withOwnerCompanyTransaction(pool, scope, 'write', (c) =>
      c.query('DELETE FROM crm_finance.cash_counts'),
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
                  'SELECT sum(cents)::text AS total FROM crm_finance.cash_ledger WHERE company_id=$1 AND account_id=$2 AND effective_on <= $3',
                  [scope.companyId, cash, '2026-04-02'],
                )
              ).rows,
          );
          assert.equal(rows[0].total, '500');
          assert.equal(
            (await p.query('SELECT * FROM crm_finance.cash_counts')).rowCount,
            0,
          );
        } finally {
          await p.end();
        }
      },
    );
}
module.exports = { verifyFinanceCash };

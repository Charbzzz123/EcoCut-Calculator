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

async function verifyFinanceContracts({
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
  const jobId = 'fin11-synthetic-job';
  await admin.query(
    `INSERT INTO crm_entries.opportunities(company_id,id,client_id,sales_status,created_at,status_changed_at,accepted_at,legacy_entry)
    SELECT company_id,$2,client_id,'accepted',now(),now(),now(),legacy_entry || jsonb_build_object('id',$2::text,'displayLabel','Synthetic trim')
    FROM crm_entries.opportunities WHERE company_id=$1 AND jsonb_typeof(legacy_entry->'form')='object' ORDER BY id LIMIT 1`,
    [scope.companyId, jobId],
  );
  await admin.query(
    'INSERT INTO crm_entries.jobs(company_id,opportunity_id) VALUES($1,$2)',
    [scope.companyId, jobId],
  );
  const base = '/finance/postgres/companies/' + scope.companyId;
  const call = (method, path, token = ownerToken) =>
    request(app.getHttpServer())
      [method](base + path)
      .auth(token, { type: 'bearer' });
  const account = {
    id: randomUUID(),
    name: 'Bank',
    kind: 'bank',
    openingCents: 200000,
    openingOn: '2026-01-01',
  };
  await call('post', '/accounts').send(account).expect(201);
  await call('post', '/accounts').send(account).expect(201);
  await call('post', '/accounts')
    .send({ ...account, name: 'Changed' })
    .expect(409);
  const create = {
    id: randomUUID(),
    jobId,
    agreedCents: 100000,
    acceptedOn: '2026-01-01',
    dueOn: '2026-02-01',
  };
  const contract = (await call('post', '/contracts').send(create).expect(201))
    .body;
  await call('post', '/contracts').send(create).expect(201);
  await call('post', '/contracts')
    .send({ ...create, id: randomUUID() })
    .expect(409);
  const path = '/contracts/' + contract.id;
  await call('get', path, unknownToken).expect(403);
  await call('post', path + '/changes', unknownToken)
    .send({})
    .expect(400);
  await request(app.getHttpServer())
    .get('/finance/postgres/companies/' + otherCompanyId + path)
    .auth(ownerToken, { type: 'bearer' })
    .expect(403);
  const payment = {
    id: randomUUID(),
    kind: 'payment',
    cents: 25000,
    accountId: account.id,
    effectiveOn: '2026-01-02',
    note: null,
  };
  const posted = await Promise.all([
    call('post', path + '/changes').send(payment),
    call('post', path + '/changes').send(payment),
  ]);
  assert.deepEqual(
    posted.map((r) => r.status),
    [201, 201],
  );
  await call('post', path + '/changes')
    .send({ ...payment, cents: 1 })
    .expect(409);
  const refund = {
    id: randomUUID(),
    kind: 'refund',
    cents: 5000,
    targetId: payment.id,
    accountId: account.id,
    effectiveOn: '2026-02-01',
  };
  await call('post', path + '/changes')
    .send(refund)
    .expect(201);
  await call('post', path + '/changes')
    .send({ ...refund, id: randomUUID(), cents: 25000 })
    .expect(409);
  const competing = await Promise.all(
    [1, 2].map(() =>
      call('post', path + '/changes').send({
        id: randomUUID(),
        kind: 'payment',
        cents: 50000,
        accountId: account.id,
        effectiveOn: '2026-02-02',
      }),
    ),
  );
  assert.deepEqual(competing.map((r) => r.status).sort(), [201, 409]);
  const writeoff = {
    id: randomUUID(),
    kind: 'writeoff',
    cents: 30000,
    effectiveOn: '2026-03-01',
    note: 'Owner approved',
  };
  await call('post', path + '/changes')
    .send(writeoff)
    .expect(201);
  const reverse = {
    id: randomUUID(),
    kind: 'reverse',
    targetId: writeoff.id,
    effectiveOn: '2026-03-02',
    note: 'Correct entry',
  };
  await call('post', path + '/changes')
    .send(reverse)
    .expect(201);
  const final = (await call('get', path).expect(200)).body;
  assert.equal(final.balance.receivedCents, 70000);
  assert.equal(final.balance.outstandingCents, 30000);
  assert.equal(final.history.length, 5);
  const unpaid = (await call('get', '/jobs?outstanding=true').expect(200)).body;
  assert.ok(unpaid.records.some((job) => job.jobId === jobId));
  const cash = (
    await call('get', '/cash-activity?from=2026-01-01&to=2026-01-31').expect(
      200,
    )
  ).body;
  assert.equal(cash.totalCents, '25000');
  const feb = (
    await call('get', '/cash-activity?from=2026-02-01&to=2026-02-28').expect(
      200,
    )
  ).body;
  assert.equal(feb.totalCents, '45000');

  // Separate contracts keep the original job available for the browser payment.
  for (const kind of ['amend', 'cancel']) {
    const copy = jobId + '-' + kind;
    await admin.query(
      `INSERT INTO crm_entries.opportunities(company_id,id,client_id,sales_status,created_at,status_changed_at,accepted_at,legacy_entry)
       SELECT company_id,$3,client_id,sales_status,created_at,status_changed_at,accepted_at,
        legacy_entry || jsonb_build_object('id',$3::text,'displayLabel',$3::text)
       FROM crm_entries.opportunities WHERE company_id=$1 AND id=$2`,
      [scope.companyId, jobId, copy],
    );
    await admin.query(
      'INSERT INTO crm_entries.jobs(company_id,opportunity_id) VALUES($1,$2)',
      [scope.companyId, copy],
    );
    const id = randomUUID();
    await call('post', '/contracts')
      .send({ ...create, id, jobId: copy })
      .expect(201);
    const url = '/contracts/' + id;
    const post = (data) =>
      call('post', url + '/changes').send({
        id: randomUUID(),
        effectiveOn: '2026-09-01',
        ...data,
      });
    const deposit = randomUUID();
    await post({ ...payment, id: deposit, effectiveOn: '2026-08-31' }).expect(
      201,
    );
    await post({
      kind,
      note: 'Scope changed',
      ...(kind === 'amend' ? { cents: 10000 } : {}),
    }).expect(201);
    const credit = kind === 'amend' ? 15000 : 25000;
    const check = async (amount, length) => {
      const { body } = await call('get', url).expect(200);
      assert.equal(body.balance.creditDueCents, amount);
      assert.equal(body.balance.outstandingCents, 0);
      assert.equal(body.history.length, length);
      assert.equal(body.history[1].note, 'Scope changed');
      assert.equal(
        body.balance.status,
        kind === 'cancel' ? 'canceled' : 'active',
      );
    };
    await check(credit, 2);
    const race = await Promise.all(
      [1, 2].map(() =>
        post({
          kind: 'refund',
          accountId: account.id,
          targetId: deposit,
          cents: credit,
        }),
      ),
    );
    assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
    await check(0, 3);
  }
  for (const [date, total] of [
    ['2026-08-31', '50000'],
    ['2026-09-01', '-40000'],
  ]) {
    const activity = await call(
      'get',
      '/cash-activity?from=' + date + '&to=' + date,
    ).expect(200);
    assert.equal(activity.body.totalCents, total);
  }
  await assert.rejects(
    withOwnerCompanyTransaction(pool, scope, 'write', (c) =>
      c.query('UPDATE crm_finance.changes SET note=note'),
    ),
    { code: '42501' },
  );
  assert.equal(
    (await pool.query('SELECT * FROM crm_finance.changes')).rowCount,
    0,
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
                  'SELECT id,kind FROM crm_finance.changes WHERE company_id=$1 AND contract_id=$2 ORDER BY position',
                  [scope.companyId, contract.id],
                )
              ).rows,
          );
          assert.deepEqual(
            rows,
            final.history.map(({ id, kind }) => ({ id, kind })),
          );
          assert.equal(
            (await restoredPool.query('SELECT * FROM crm_finance.changes'))
              .rowCount,
            0,
          );
        } finally {
          await restoredPool.end();
        }
      },
    );
}
module.exports = { verifyFinanceContracts };

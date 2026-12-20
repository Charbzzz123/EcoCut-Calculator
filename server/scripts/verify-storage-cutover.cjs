const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
const {
  compareReconciliation,
} = require('./verify-postgres-reconciliation.cjs');
const {
  withSyntheticPostgresRestore,
} = require('./synthetic-postgres-restore.cjs');

async function verifyStorageCutover({
  app,
  admin,
  control,
  source,
  runtimeUrl,
  restoreBin,
  scope,
  pool,
  otherCompanyId,
  ownerId,
  ownerToken,
  loaders,
}) {
  // This runs last in the disposable fixture, after the ordinary workflow checks.
  await admin.query(
    "UPDATE crm_access.memberships SET role='owner', revoked_at=NULL WHERE company_id=$1 AND user_id=$2",
    [scope.companyId, ownerId],
  );
  await admin.query(
    "INSERT INTO crm_access.memberships(company_id,user_id,role) VALUES($1,$2,'owner') ON CONFLICT(company_id,user_id) DO UPDATE SET role='owner',revoked_at=NULL",
    [otherCompanyId, ownerId],
  );
  const call = (method, path) =>
    request(app.getHttpServer())
      [method](path)
      .auth(ownerToken, { type: 'bearer' });
  const company = scope.companyId;
  const summary = async (id) =>
    (
      await call(
        'get',
        '/storage/postgres/companies/' + id + '/reconciliation',
      ).expect(200)
    ).body;
  const before = await summary(company);
  const otherBefore = await summary(otherCompanyId);
  for (const load of loaders) assert.equal((await load()).status, 'unchanged');
  assert.deepEqual(await summary(company), before);
  const addressKey = 'cutover-rehearsal';
  await admin.query(
    "INSERT INTO crm_usage.address_accounts(company_id,provider,account_key) VALUES($1,'google',$2)",
    [company, addressKey],
  );
  await call(
    'post',
    '/addresses/postgres/companies/' +
      company +
      '/accounts/' +
      addressKey +
      '/reservations',
  )
    .send({ metric: 'autocomplete_requests' })
    .expect(200);
  const lead = {
    variant: 'warm-lead',
    form: {
      firstName: 'Cutover',
      lastName: 'Fixture',
      address: '3 Synthetic Street',
      phone: '(514) 555-0191',
      email: 'cutover@example.test',
      jobType: 'Trim',
      jobValue: '125.00',
    },
    hedges: {
      'hedge-1': { state: 'trim', trim: { mode: 'custom', inside: true } },
      'hedge-2': { state: 'none' },
    },
  };
  const key = randomUUID();
  const create = () =>
    call('post', '/entries/postgres/companies/' + company)
      .set('Idempotency-Key', key)
      .send(lead);
  const created = await create().expect(201);
  assert.deepEqual((await create().expect(201)).body, created.body);
  await call('post', '/employees/postgres/companies/' + company + '/roster')
    .send({
      firstName: 'Cutover',
      lastName: 'Crew',
      phone: '(514) 555-0192',
      role: 'Crew',
      hourlyRate: 25,
    })
    .expect(201);
  await call(
    'post',
    '/communications/postgres/companies/' +
      company +
      '/suppressions/unsubscribe',
  )
    .send({
      channel: 'email',
      email: 'cutover@example.test',
      reason: 'synthetic rehearsal',
    })
    .expect(204);
  const {
    syncChatPage,
  } = require('../src/communications/postgres-chat-writes.ts');
  const {
    withOwnerCompanyTransaction,
  } = require('../src/postgres/company-transaction.ts');
  await syncChatPage(pool, scope, [
    {
      conversationId: 'cutover-thread',
      messageId: 'cutover-message',
      timestamp: '2099-01-01T00:00:00Z',
      content: 'Synthetic cutover',
      direction: 'inbound',
    },
  ]);
  const overlay = (db) =>
    withOwnerCompanyTransaction(
      db,
      scope,
      'read',
      async (client) =>
        (
          await client.query(
            'SELECT kind,legacy_key,payload FROM crm_communications.runtime_chat_records WHERE company_id=$1 ORDER BY kind,legacy_key',
            [company],
          )
        ).rows,
    );
  const expectedOverlay = await overlay(pool);
  assert.ok(
    expectedOverlay.some(
      (row) => row.kind === 'message' && row.legacy_key === 'cutover-message',
    ),
  );
  const after = await summary(company);
  assert.equal(after.addresses.accounts, before.addresses.accounts + 1);
  assert.equal(after.addresses.counterRows, before.addresses.counterRows + 1);
  assert.equal(after.entries.opportunities, before.entries.opportunities + 1);
  assert.equal(
    after.entries.openOpportunities,
    before.entries.openOpportunities + 1,
  );
  assert.equal(after.crew.roster, before.crew.roster + 1);
  assert.equal(
    after.communications.runtimeSuppressions,
    before.communications.runtimeSuppressions + 1,
  );
  assert.deepEqual(await summary(otherCompanyId), otherBefore);
  // The UI exports this same company summary as JSON.
  const exported = JSON.parse(JSON.stringify(after));
  assert.deepEqual(compareReconciliation(after, exported), {
    status: 'matched',
    differences: [],
  });
  assert.equal(compareReconciliation(before, exported).status, 'mismatch');
  // Reimport must refuse to overwrite application changes to imported tables.
  for (const index of [1, 2])
    await assert.rejects(loaders[index], /Imported rows differ/);
  for (const index of [0, 3])
    assert.equal((await loaders[index]()).status, 'unchanged');
  assert.deepEqual(await summary(company), after);
  if (!restoreBin) return;
  await withSyntheticPostgresRestore(
    control,
    source,
    restoreBin,
    async (restored) => {
      const { Pool } = require('pg');
      const {
        PostgresReconciliationController,
      } = require('../src/storage/postgres-reconciliation.controller.ts');
      const url = new URL(runtimeUrl);
      url.pathname = restored.pathname;
      const pool = new Pool({ connectionString: url.href });
      try {
        const controller = new PostgresReconciliationController(
          {
            verifyAuthorization: async () => ({
              issuer: scope.issuer,
              subject: scope.subject,
            }),
          },
          pool,
        );
        assert.deepEqual(await overlay(pool), expectedOverlay);
        for (const [id, expected] of [
          [company, exported],
          [otherCompanyId, otherBefore],
        ]) {
          const recovered = await controller.summary(undefined, id);
          assert.deepEqual(compareReconciliation(expected, recovered), {
            status: 'matched',
            differences: [],
          });
          assert.deepEqual(recovered, expected);
        }
      } finally {
        await pool.end();
      }
    },
  );
}
module.exports = { verifyStorageCutover };

async function verifyIsolatedStorageCutover(f) {
  const { Client, Pool } = require('pg');
  await withSyntheticPostgresRestore(
    f.control,
    f.source,
    f.restoreBin,
    async (source) => {
      const admin = new Client({ connectionString: source.href });
      const writerUrl = new URL(f.writerUrl);
      writerUrl.pathname = source.pathname;
      const writer = new Client({ connectionString: writerUrl.href });
      const runtimeUrl = new URL(f.runtimeUrl);
      runtimeUrl.pathname = source.pathname;
      const pool = new Pool({ connectionString: runtimeUrl.href, max: 1 });
      let app;
      try {
        await admin.connect();
        await writer.connect();
        const module = await f.Test.createTestingModule({
          imports: [...f.modules, f.AuthModule, f.SyntheticPostgresModule],
          controllers: [f.employeeController],
          providers: [f.employeeService],
        })
          .overrideProvider(f.poolToken)
          .useValue(pool)
          .overrideProvider(f.verifier)
          .useValue({ verifyAuthorization: f.verifyAuthorization })
          .compile();
        app = module.createNestApplication({ logger: false });
        await app.init();
        const guardPool = new Pool({
          connectionString: runtimeUrl.href,
          max: 1,
        });
        const {
          COMPANY_LOGIN_PRIVILEGES_SQL,
        } = require('../src/postgres/company-postgres.config.ts');
        assert.equal(
          (await guardPool.query(COMPANY_LOGIN_PRIVILEGES_SQL)).rows[0]?.safe,
          true,
        );
        assert.equal(
          (await admin.query(COMPANY_LOGIN_PRIVILEGES_SQL)).rows[0]?.safe,
          false,
        );
        let productionApp;
        try {
          const {
            ProductionApiModule,
          } = require('../src/production-api.module.ts');
          const productionModule = await f.Test.createTestingModule({
            imports: [ProductionApiModule],
          })
            .overrideProvider(f.poolToken)
            .useValue(guardPool)
            .overrideProvider(f.verifier)
            .useValue({ verifyAuthorization: f.verifyAuthorization })
            .compile();
          productionApp = productionModule.createNestApplication({
            logger: false,
          });
          await productionApp.init();
          const call = (method, path) =>
            request(productionApp.getHttpServer())[method](path);
          await admin.query(
            'INSERT INTO crm_access.access_managers(user_id) VALUES($1)',
            [f.ownerId],
          );
          const requester = () => f.requesterToken;
          const hubCall = (method, path, token) => {
            const req = call(method, path);
            return token ? req.auth(token, { type: 'bearer' }) : req;
          };
          await hubCall('get', '/hub/companies').expect(401);
          const initial = await hubCall(
            'get',
            '/hub/companies',
            requester(),
          ).expect(200);
          assert.equal(initial.body.canManage, false);
          assert.ok(initial.body.companies.every((c) => c.role === null));
          await hubCall('get', '/hub/administration', requester())
            .set('x-operator-role', 'owner')
            .expect(403);
          const requestPath = '/hub/companies/' + f.otherCompanyId + '/request';
          await hubCall('post', requestPath, requester()).expect(201);
          await hubCall('post', requestPath, requester()).expect(201);
          let adminList = await hubCall(
            'get',
            '/hub/administration',
            f.ownerToken,
          ).expect(200);
          let pending = adminList.body.requests.find(
            (r) => r.companyId === f.otherCompanyId,
          );
          assert.ok(pending);
          await hubCall(
            'post',
            '/hub/requests/' + pending.id + '/review',
            requester(),
          )
            .send({ approve: true })
            .expect(403);
          await hubCall(
            'post',
            '/hub/requests/' + pending.id + '/review',
            f.ownerToken,
          )
            .send({ approve: true })
            .expect(201);
          const approved = await hubCall(
            'get',
            '/hub/companies',
            requester(),
          ).expect(200);
          assert.equal(
            approved.body.companies.find((c) => c.id === f.otherCompanyId).role,
            'owner',
          );
          await hubCall(
            'get',
            '/storage/postgres/companies/' +
              f.otherCompanyId +
              '/reconciliation',
            requester(),
          ).expect(200);
          await hubCall(
            'post',
            '/hub/companies/' +
              f.otherCompanyId +
              '/members/' +
              pending.userId +
              '/revoke',
            f.ownerToken,
          ).expect(201);
          await hubCall(
            'get',
            '/storage/postgres/companies/' +
              f.otherCompanyId +
              '/reconciliation',
            requester(),
          ).expect(403);
          for (let i = 0; i < 2; i++) {
            await hubCall('post', requestPath, requester()).expect(201);
            adminList = await hubCall(
              'get',
              '/hub/administration',
              f.ownerToken,
            ).expect(200);
            pending = adminList.body.requests.find(
              (r) => r.companyId === f.otherCompanyId,
            );
            await hubCall(
              'post',
              '/hub/requests/' + pending.id + '/review',
              f.ownerToken,
            )
              .send({ approve: false })
              .expect(201);
          }
          await hubCall('post', requestPath, requester()).expect(429);
          const path =
            '/storage/postgres/companies/' +
            f.scope.companyId +
            '/reconciliation';
          await call('get', path).expect(401);
          await call('get', path)
            .auth(f.unexpiringToken, { type: 'bearer' })
            .expect(401);
          const writePath =
            '/communications/postgres/companies/' +
            f.scope.companyId +
            '/suppressions/unsubscribe';
          await call('post', writePath).send({}).expect(401);
          await call('post', writePath)
            .auth(f.ownerToken, { type: 'bearer' })
            .send({})
            .expect(400);
          await call('get', path)
            .auth(f.ownerToken, { type: 'bearer' })
            .expect(200);
          await call(
            'get',
            '/storage/postgres/companies/' +
              f.otherCompanyId +
              '/reconciliation',
          )
            .auth(f.ownerToken, { type: 'bearer' })
            .set('x-operator-role', 'owner')
            .expect(403);
          await call('get', '/employees/roster')
            .auth(f.ownerToken, { type: 'bearer' })
            .expect(404);
          await call(
            'post',
            '/communications/postgres/companies/' +
              f.scope.companyId +
              '/chat-rehearsal/reserve',
          )
            .auth(f.ownerToken, { type: 'bearer' })
            .expect(404);
          await call(
            'get',
            '/calendar/postgres/companies/' + f.scope.companyId + '/events',
          )
            .auth(f.ownerToken, { type: 'bearer' })
            .expect(403);
          await admin.query(
            'UPDATE crm_access.memberships SET revoked_at=now() WHERE company_id=$1 AND user_id=$2',
            [f.scope.companyId, f.ownerId],
          );
          try {
            await call('get', path)
              .auth(f.ownerToken, { type: 'bearer' })
              .expect(403);
          } finally {
            await admin.query(
              'UPDATE crm_access.memberships SET revoked_at=NULL WHERE company_id=$1 AND user_id=$2',
              [f.scope.companyId, f.ownerId],
            );
          }
          await call('get', path)
            .auth(f.ownerToken, { type: 'bearer' })
            .expect(200);
        } finally {
          if (productionApp) await productionApp.close();
          else await guardPool.end();
        }
        await verifyStorageCutover({
          ...f,
          app,
          admin,
          source,
          pool,
          runtimeUrl: runtimeUrl.href,
          loaders: f.loaders(writer),
        });
      } finally {
        if (app) await app.close();
        else await pool.end();
        await Promise.allSettled([admin.end(), writer.end()]);
      }
    },
  );
}
module.exports.verifyIsolatedStorageCutover = verifyIsolatedStorageCutover;

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const request = require('supertest');
const {
  withSyntheticPostgresRestore,
} = require('./synthetic-postgres-restore.cjs');

async function verifyCrmRecovery({
  app,
  admin,
  control,
  source,
  runtimeUrl,
  restoreBin,
  scope,
  ownerId,
  otherCompanyId,
  ownerToken,
  unknownToken,
  Test,
  EntraTokenVerifier,
  SYNTHETIC_POSTGRES_POOL,
  verifyAuthorization,
}) {
  const call = (application, method, path, token = ownerToken) =>
    request(application.getHttpServer())
      [method](path)
      .auth(token, { type: 'bearer' });
  const base = '/retention/postgres/companies/' + scope.companyId;
  const client = (
    await call(app, 'post', '/entries/postgres/companies/' + scope.companyId)
      .set('Idempotency-Key', randomUUID())
      .send({
        variant: 'customer',
        form: {
          firstName: 'Recovery',
          lastName: 'Synthetic',
          address: 'Recovery Test Road',
          phone: '5145550197',
          email: 'recovery@example.test',
          jobType: 'Recovery trim',
          jobValue: '100.00',
        },
        hedges: {},
      })
      .expect(201)
  ).body;
  const prefPath = base + '/clients/' + client.clientId;
  const initial = (await call(app, 'get', prefPath).expect(200)).body;
  const grant = {
    requestId: randomUUID(),
    revision: 0,
    preferences: { ...initial.preferences, permission: 'granted' },
    reason: 'Synthetic permission',
  };
  await call(app, 'post', prefPath).send(grant).expect(200);
  const followPath =
    '/follow-ups/postgres/companies/' + scope.companyId + '/' + client.id;
  await call(app, 'post', followPath)
    .send({
      requestId: randomUUID(),
      revision: 0,
      kind: 'create',
      action: 'Recovery follow-up',
      dueOn: '2090-01-01',
      notes: 'Synthetic',
    })
    .expect(200);
  await admin.query(
    'UPDATE crm_entries.jobs SET execution=$3 WHERE company_id=$1 AND opportunity_id=$2',
    [
      scope.companyId,
      client.id,
      { status: 'completed', endedAt: '2025-06-12T16:00:00Z' },
    ],
  );
  const roundPath = base + '/rounds/' + randomUUID();
  await call(app, 'post', roundPath)
    .send({
      requestId: randomUUID(),
      name: 'Recovery round',
      from: '2025-01-01',
      to: '2025-12-31',
      service: 'Recovery trim',
      maxRetries: 1,
      retryDays: 3,
    })
    .expect(200);
  await call(app, 'post', roundPath + '/clients/' + client.clientId)
    .send({
      requestId: randomUUID(),
      revision: 0,
      outcome: 'skip-season',
      note: 'Synthetic decline',
      nextOn: null,
      advance: false,
      confirmed: false,
    })
    .expect(200);
  const reminderPath = base + '/reminders/' + randomUUID();
  const reminder = {
    requestId: randomUUID(),
    revision: 0,
    clientId: client.clientId,
    kind: 'callback',
    title: 'Recovery callback',
    dueOn: '2090-01-01',
    notes: 'Synthetic',
    status: 'pending',
  };
  const attempts = await Promise.all([
    call(app, 'post', reminderPath).send(reminder),
    call(app, 'post', reminderPath).send(reminder),
  ]);
  assert.deepEqual(
    attempts.map((r) => r.status),
    [200, 200],
  );
  assert.deepEqual(attempts[0].body, attempts[1].body);
  await call(app, 'post', prefPath)
    .send({
      ...grant,
      requestId: randomUUID(),
      revision: 1,
      preferences: { ...grant.preferences, doNotContact: true },
      reason: 'Synthetic stop',
    })
    .expect(200);
  const paths = [
    prefPath,
    base + '/reminders',
    followPath + '/history',
    roundPath,
  ];
  const snapshot = async (application) =>
    Promise.all(
      paths.map(
        async (path) => (await call(application, 'get', path).expect(200)).body,
      ),
    );
  const before = await snapshot(app);
  assert.equal(before[0].preferences.doNotContact, true);
  assert.equal(
    before[1].find((r) => r.id === reminderPath.split('/').pop()).status,
    'review',
  );
  assert.equal(
    before[3].members.find((m) => m.client_id === client.clientId).outcome,
    'skip-season',
  );

  async function verifyFresh(url, membershipAdmin) {
    const freshPool = new Pool({ connectionString: url });
    let freshApp;
    try {
      const module = await Test.createTestingModule({
        imports: [
          require('../src/auth/auth.module').AuthModule,
          require('../src/postgres/synthetic-postgres.module')
            .SyntheticPostgresModule,
          require('../src/hub/company-hub.module').CompanyHubModule,
          require('../src/entries/postgres-entries.module')
            .PostgresEntriesModule,
        ],
        providers: [
          {
            provide: require('@nestjs/core').APP_GUARD,
            useClass: require('../src/security/company-api.guard')
              .CompanyApiGuard,
          },
        ],
      })
        .overrideProvider(SYNTHETIC_POSTGRES_POOL)
        .useValue(freshPool)
        .overrideProvider(EntraTokenVerifier)
        .useValue({ verifyAuthorization })
        .compile();
      freshApp = module.createNestApplication({ logger: false });
      await freshApp.init();
      assert.deepEqual(await snapshot(freshApp), before);
      await call(freshApp, 'get', prefPath, unknownToken).expect(403);
      await call(
        freshApp,
        'get',
        prefPath.replace(scope.companyId, otherCompanyId),
      ).expect(403);
      await call(freshApp, 'post', reminderPath)
        .send({
          ...reminder,
          requestId: randomUUID(),
          revision: 1,
        })
        .expect(409);
      await membershipAdmin.query(
        'UPDATE crm_access.memberships SET revoked_at=now() WHERE company_id=$1 AND user_id=$2',
        [scope.companyId, ownerId],
      );
      try {
        await call(freshApp, 'get', prefPath).expect(403);
      } finally {
        await membershipAdmin.query(
          'UPDATE crm_access.memberships SET revoked_at=NULL WHERE company_id=$1 AND user_id=$2',
          [scope.companyId, ownerId],
        );
      }
      assert.deepEqual(await snapshot(freshApp), before);
    } finally {
      if (freshApp) await freshApp.close();
      else await freshPool.end();
    }
  }
  await verifyFresh(runtimeUrl, admin);
  if (restoreBin) {
    await withSyntheticPostgresRestore(
      control,
      source,
      restoreBin,
      async (restored) => {
        const restoredAdmin = new Pool({ connectionString: restored.href });
        try {
          const runtime = new URL(runtimeUrl);
          runtime.pathname = restored.pathname;
          await verifyFresh(runtime.href, restoredAdmin);
        } finally {
          await restoredAdmin.end();
        }
      },
    );
  }
}

module.exports = { verifyCrmRecovery };

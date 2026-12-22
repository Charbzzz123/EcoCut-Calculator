const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');

async function verifyRetention({
  app,
  scope,
  otherCompanyId,
  ownerToken,
  unknownToken,
}) {
  const call = (method, path, token = ownerToken) =>
    request(app.getHttpServer())[method](path).auth(token, { type: 'bearer' });
  const created = await call(
    'post',
    '/entries/postgres/companies/' + scope.companyId,
  )
    .set('Idempotency-Key', randomUUID())
    .send({
      variant: 'warm-lead',
      form: {
        firstName: 'Taylor',
        lastName: 'Retention',
        address: 'Synthetic Road',
        phone: '5145550144',
        email: 'taylor-retention@example.test',
        jobType: 'Trim',
        jobValue: '100.00',
      },
      hedges: {},
    })
    .expect(201);
  const id = created.body.clientId;
  const base = '/retention/postgres/companies/' + scope.companyId;
  const pref = base + '/clients/' + id;
  const initial = (await call('get', pref).expect(200)).body;
  assert.equal(initial.preferences.permission, 'unknown');
  await call('get', pref, unknownToken).expect(403);
  await call('get', pref.replace(scope.companyId, otherCompanyId)).expect(403);
  const grant = {
    requestId: randomUUID(),
    revision: 0,
    preferences: { ...initial.preferences, permission: 'granted' },
    reason: 'Synthetic permission',
  };
  await call('post', pref).send(grant).expect(200);
  await call('post', pref).send(grant).expect(200);
  await call('post', pref)
    .send({ ...grant, requestId: randomUUID() })
    .expect(409);
  const rid = randomUUID();
  const reminder = {
    requestId: randomUUID(),
    revision: 0,
    clientId: id,
    kind: 'callback',
    title: 'Call',
    dueOn: '2027-04-01',
    notes: 'Synthetic',
    status: 'pending',
  };
  await call('post', base + '/reminders/' + rid)
    .send(reminder)
    .expect(200);
  await call('post', base + '/reminders/' + rid)
    .send(reminder)
    .expect(200);
  await call('post', pref)
    .send({
      ...grant,
      requestId: randomUUID(),
      revision: 1,
      preferences: { ...grant.preferences, doNotContact: true },
      reason: 'Requested stop',
    })
    .expect(200);
  const list = (await call('get', base + '/reminders').expect(200)).body;
  assert.equal(list.find((r) => r.id === rid).status, 'review');
  await call('post', base + '/reminders/' + rid)
    .send({ ...reminder, requestId: randomUUID(), revision: 1 })
    .expect(409);
  await call('get', base + '/preview?from=2026-01-01&to=2026-12-31').expect(
    200,
  );
  await call('get', base + '/preview?from=2026-02-30&to=2026-12-31').expect(
    400,
  );
  const seasons = {
    requestId: randomUUID(),
    revision: 0,
    seasons: [{ name: 'Spring', startOn: '2027-03-01' }],
  };
  await call('post', base + '/seasons')
    .send(seasons)
    .expect(200);
  await call('post', base + '/seasons')
    .send(seasons)
    .expect(200);
}
module.exports = { verifyRetention };

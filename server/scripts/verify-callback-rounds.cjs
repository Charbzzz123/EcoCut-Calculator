const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
async function verifyCallbackRounds({
  app,
  admin,
  scope,
  otherCompanyId,
  ownerToken,
  unknownToken,
}) {
  const call = (method, path, token = ownerToken) =>
    request(app.getHttpServer())[method](path).auth(token, { type: 'bearer' });
  const created = (
    await call('post', '/entries/postgres/companies/' + scope.companyId)
      .set('Idempotency-Key', randomUUID())
      .send({
        variant: 'customer',
        form: {
          firstName: 'Round',
          lastName: 'Synthetic',
          address: 'Round Test Road',
          phone: '5145550188',
          email: 'round@example.test',
          jobType: 'Round trim',
          jobValue: '100.00',
        },
        hedges: {},
      })
      .expect(201)
  ).body;
  await admin.query(
    'UPDATE crm_entries.jobs SET execution=$3 WHERE company_id=$1 AND opportunity_id=$2',
    [
      scope.companyId,
      created.id,
      // The timestamp's calendar prefix is outside the company reporting year.
      { status: 'completed', endedAt: '2026-01-01T00:30:00+09:00' },
    ],
  );
  const base = '/retention/postgres/companies/' + scope.companyId;
  const pref = (
    await call('get', base + '/clients/' + created.clientId).expect(200)
  ).body;
  await call('post', base + '/clients/' + created.clientId)
    .send({
      requestId: randomUUID(),
      revision: 0,
      preferences: { ...pref.preferences, permission: 'granted' },
      reason: 'Synthetic consent',
    })
    .expect(200);
  const rid = randomUUID(),
    start = {
      requestId: randomUUID(),
      name: 'Spring 2026',
      from: '2025-01-01',
      to: '2025-12-31',
      service: 'Round trim',
      maxRetries: 1,
      retryDays: 3,
    };
  await call('post', base + '/rounds/' + rid)
    .send(start)
    .expect(200);
  assert.ok(
    (await call('get', base + '/rounds').expect(200)).body.some(
      (r) => r.id === rid,
    ),
  );
  const overlapping = randomUUID();
  await call('post', base + '/rounds/' + overlapping)
    .send({ ...start, requestId: randomUUID(), name: 'Overlapping round' })
    .expect(200);
  assert.equal(
    (await call('get', base + '/rounds/' + overlapping).expect(200)).body
      .members.length,
    0,
  );
  await call('post', base + '/rounds/' + rid)
    .send(start)
    .expect(200);
  await call('get', base + '/rounds', unknownToken).expect(403);
  await call(
    'get',
    base.replace(scope.companyId, otherCompanyId) + '/rounds',
  ).expect(403);
  const read = async () =>
    (await call('get', base + '/rounds/' + rid).expect(200)).body;
  assert.equal((await read()).members[0].client_id, created.clientId);
  const path = base + '/rounds/' + rid + '/clients/' + created.clientId;
  const outcome = {
    requestId: randomUUID(),
    revision: 0,
    outcome: 'no-answer',
    note: 'Synthetic voicemail',
    nextOn: '2090-01-01',
    advance: true,
    confirmed: false,
  };
  await call('post', path).send(outcome).expect(200);
  await call('post', path).send(outcome).expect(200);
  await call('post', path)
    .send({ ...outcome, requestId: randomUUID() })
    .expect(409);
  assert.equal((await read()).members[0].completed, '2025-12-31');
  assert.equal((await read()).members[0].outcome, 'no-answer');
  assert.equal((await read()).members[0].reason, 'callback pending');
  const reminder = (
    await call('get', base + '/reminders').expect(200)
  ).body.find((r) => r.clientId === created.clientId);
  const snooze = {
    requestId: randomUUID(),
    revision: reminder.revision,
    clientId: created.clientId,
    kind: 'callback',
    title: reminder.title,
    dueOn: '2091-01-02',
    notes: 'Rescheduled from reminders',
    status: 'pending',
  };
  await call('post', base + '/reminders/' + reminder.id)
    .send(snooze)
    .expect(200);
  assert.equal((await read()).members[0].nextOn, snooze.dueOn);
  await call('post', base + '/reminders/' + reminder.id)
    .send({
      ...snooze,
      requestId: randomUUID(),
      revision: 2,
      dueOn: '2000-01-01',
    })
    .expect(200);
  assert.equal((await read()).members[0].reason, 'eligible');
  await call('post', path)
    .send({
      ...outcome,
      requestId: randomUUID(),
      revision: 1,
      nextOn: '2000-01-01',
      advance: false,
    })
    .expect(200);
  await call('post', path)
    .send({ ...outcome, requestId: randomUUID(), revision: 2, advance: true })
    .expect(200);
  assert.equal((await read()).members[0].outcome, 'review');
  assert.equal((await read()).members[0].history.length, 3);
  const correction = {
    ...outcome,
    requestId: randomUUID(),
    revision: 3,
    outcome: 'skip-season',
    nextOn: null,
    advance: false,
  };
  await call('post', path).send(correction).expect(200);
  assert.equal((await read()).members[0].outcome, 'skip-season');
  await call('post', path)
    .send({
      ...correction,
      requestId: randomUUID(),
      revision: 4,
      outcome: 'do-not-contact',
    })
    .expect(400);
  await call('post', path)
    .send({
      ...correction,
      requestId: randomUUID(),
      revision: 4,
      outcome: 'do-not-contact',
      confirmed: true,
    })
    .expect(200);
  await call('post', path)
    .send({
      ...correction,
      revision: 5,
      requestId: randomUUID(),
      outcome: 'review',
    })
    .expect(200);
  assert.equal(
    (await call('get', base + '/clients/' + created.clientId).expect(200)).body
      .preferences.doNotContact,
    true,
  );
}
module.exports = { verifyCallbackRounds };

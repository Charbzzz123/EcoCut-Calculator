const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');

async function verifyCustomerRelationships({
  app,
  scope,
  otherCompanyId,
  ownerToken,
  unknownToken,
}) {
  const call = (method, path, token = ownerToken) =>
    request(app.getHttpServer())[method](path).auth(token, { type: 'bearer' });
  const base = '/relationships/postgres/companies/' + scope.companyId;
  const entries = '/entries/postgres/companies/' + scope.companyId;
  const create = async (name, phone) => {
    const result = await call('post', entries)
      .set('Idempotency-Key', randomUUID())
      .send({
        variant: 'warm-lead',
        form: {
          firstName: name,
          lastName: 'Relation',
          address: name + ' Synthetic Road',
          phone,
          email: name.toLowerCase() + '-relation@example.test',
          jobType: 'Trim',
          jobValue: '100.00',
        },
        hedges: {},
      })
      .expect(201);
    return result.body.clientId;
  };
  const a = await create('Alex', '5145550121'),
    b = await create('Morgan', '5145550122'),
    c = await create('Sam', '5145550123');
  const read = async (id) =>
    (await call('get', base + '/' + id).expect(200)).body;
  const change = (id, command, token = ownerToken, path = base) =>
    call('post', path + '/' + id, token).send(command);
  const cmd = (revision, kind, targetId) => ({
    requestId: randomUUID(),
    revision,
    kind,
    ...(targetId ? { targetId } : {}),
    note: 'Synthetic correction',
  });
  await call('get', base + '/' + a, unknownToken).expect(403);
  await change(a, cmd(0, 'create-household'), unknownToken).expect(403);
  await change(
    a,
    cmd(0, 'create-household'),
    ownerToken,
    '/relationships/postgres/companies/' + otherCompanyId,
  ).expect(403);
  const initial = cmd(0, 'set-referrer', a);
  const first = (await change(b, initial).expect(200)).body;
  assert.deepEqual((await change(b, initial).expect(200)).body, first);
  await change(b, { ...initial, targetId: c }).expect(409);
  assert.equal((await read(b)).referrer.id, a);
  assert.deepEqual(
    (await read(a)).referred.map((x) => x.id),
    [b],
  );
  await change(a, cmd(first.revision, 'set-referrer', b)).expect(409);
  await change(a, cmd(first.revision, 'set-referrer', a)).expect(400);
  const corrected = (
    await change(b, cmd(first.revision, 'set-referrer', c)).expect(200)
  ).body;
  assert.equal((await read(a)).referred.length, 0);
  assert.equal((await read(c)).referred[0].id, b);
  await change(b, cmd(first.revision, 'clear-referrer')).expect(409);
  const cleared = (
    await change(b, cmd(corrected.revision, 'clear-referrer')).expect(200)
  ).body;
  assert.equal((await read(b)).referrer, null);
  const household = (
    await change(a, cmd(cleared.revision, 'create-household')).expect(200)
  ).body;
  const joined = (
    await change(b, cmd(household.revision, 'join-household', a)).expect(200)
  ).body;
  assert.equal((await read(a)).members[0].id, b);
  assert.ok(
    (await read(a)).history.some(
      (e) => e.kind === 'join-household' && e.clientName === 'Morgan Relation',
    ),
  );
  assert.equal((await read(b)).members[0].id, a);
  assert.notEqual(
    (await read(a)).client.address,
    (await read(b)).client.address,
  );
  const left = (
    await change(b, cmd(joined.revision, 'leave-household')).expect(200)
  ).body;
  assert.equal((await read(b)).householdId, null);
  assert.equal((await read(a)).members.length, 0);
  const history = (await read(b)).history;
  assert.deepEqual(
    history.map((x) => x.kind),
    [
      'leave-household',
      'join-household',
      'clear-referrer',
      'set-referrer',
      'set-referrer',
    ],
  );
  assert.equal(history[3].previous.referrerId, a);
  assert.equal(history[3].next.referrerId, c);
  assert.ok(history.every((x) => x.actorId && x.recordedAt));
  assert.equal(left.revision, (await read(a)).revision);
}
module.exports = { verifyCustomerRelationships };

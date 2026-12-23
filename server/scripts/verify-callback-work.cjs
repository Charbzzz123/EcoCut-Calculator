const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
async function verifyCallbackWork({
  app,
  admin,
  scope,
  otherCompanyId,
  ownerToken,
  unknownToken,
}) {
  const call = (method, path, token = ownerToken) =>
    request(app.getHttpServer())[method](path).auth(token, { type: 'bearer' });
  const entries = '/entries/postgres/companies/' + scope.companyId;
  const base = '/retention/postgres/companies/' + scope.companyId;
  const form = {
    firstName: 'Conversion',
    lastName: 'Synthetic',
    address: 'Test Road',
    phone: '5145550161',
    email: 'conversion@example.test',
    jobType: 'Conversion trim',
    jobValue: '100',
  };
  const create = async (data) =>
    (
      await call('post', entries)
        .set('Idempotency-Key', randomUUID())
        .send(data)
        .expect(201)
    ).body;
  const prior = await create({ variant: 'customer', form, hedges: {} });
  await admin.query(
    'UPDATE crm_entries.jobs SET execution=$3 WHERE company_id=$1 AND opportunity_id=$2',
    [
      scope.companyId,
      prior.id,
      { status: 'completed', endedAt: '2025-06-10T12:00:00Z' },
    ],
  );
  const pref = (
    await call('get', base + '/clients/' + prior.clientId).expect(200)
  ).body;
  await call('post', base + '/clients/' + prior.clientId)
    .send({
      requestId: randomUUID(),
      revision: 0,
      preferences: { ...pref.preferences, permission: 'granted' },
      reason: 'Synthetic consent',
    })
    .expect(200);
  const addPast = async (name, phone, email) => {
    const record = await create({
      variant: 'customer',
      form: { ...form, firstName: name, phone, email },
      hedges: {},
    });
    await admin.query(
      'UPDATE crm_entries.jobs SET execution=$3 WHERE company_id=$1 AND opportunity_id=$2',
      [
        scope.companyId,
        record.id,
        { status: 'completed', endedAt: '2025-06-10T12:00:00Z' },
      ],
    );
    const p = (
      await call('get', base + '/clients/' + record.clientId).expect(200)
    ).body;
    await call('post', base + '/clients/' + record.clientId)
      .send({
        requestId: randomUUID(),
        revision: 0,
        preferences: { ...p.preferences, permission: 'granted' },
        reason: 'Synthetic consent',
      })
      .expect(200);
    return record;
  };
  const fresh = await addPast('Fresh', '5145550162', 'fresh@example.test');
  const shared = await addPast('Shared', '5145550163', 'shared@example.test');
  const round = randomUUID();
  await call('post', base + '/rounds/' + round)
    .send({
      requestId: randomUUID(),
      name: 'Conversion round',
      from: '2025-01-01',
      to: '2025-12-31',
      service: form.jobType,
    })
    .expect(200);
  const overlap = randomUUID();
  await call('post', base + '/rounds/' + overlap)
    .send({
      requestId: randomUUID(),
      name: 'All services overlap',
      from: '2025-01-01',
      to: '2025-12-31',
      service: null,
    })
    .expect(200);
  const overlapMembers = (
    await call('get', base + '/rounds/' + overlap).expect(200)
  ).body.members;
  assert.ok(
    !overlapMembers.some((m) =>
      [prior.clientId, fresh.clientId, shared.clientId].includes(m.client_id),
    ),
  );
  const path =
    base + '/rounds/' + round + '/clients/' + prior.clientId + '/work';
  // An inbound booking arrives after the list was frozen. An unrelated service stays separate.
  await create({
    variant: 'warm-lead',
    clientId: prior.clientId,
    form: { ...form, jobType: 'Unrelated service' },
    hedges: {},
  });
  const inbound = await create({
    variant: 'customer',
    clientId: prior.clientId,
    form,
    hedges: {},
  });
  const booking = {
    start: '2090-06-10T12:00:00.000Z',
    end: '2090-06-10T13:00:00.000Z',
  };
  await call('put', entries + '/' + inbound.id + '/calendar')
    .send({ ...booking, expectedRevision: '0' })
    .expect(200);
  const matches = (await call('get', path).expect(200)).body.matches;
  assert.equal(matches.length, 1);
  assert.equal(matches[0].id, inbound.id);
  assert.ok(matches[0].calendar);
  await call('get', path, unknownToken).expect(403);
  await call('get', path.replace(scope.companyId, otherCompanyId)).expect(403);
  const command = {
    requestId: randomUUID(),
    revision: 0,
    service: form.jobType,
    opportunityId: inbound.id,
    jobValue: '',
    booking: null,
    note: 'Linked inbound booking',
    confirmed: true,
  };
  await call('post', path)
    .send({
      ...command,
      requestId: randomUUID(),
      opportunityId: null,
      jobValue: '100',
    })
    .expect(409);
  assert.equal(
    (await call('post', path).send(command).expect(200)).body.opportunityId,
    inbound.id,
  );
  await call('post', path).send(command).expect(200);
  await call('post', path)
    .send({ ...command, note: 'Different' })
    .expect(409);
  const read = async () =>
    (
      await call('get', base + '/rounds/' + round).expect(200)
    ).body.members.find((m) => m.client_id === prior.clientId);
  assert.equal((await read()).work.state, 'booked');
  const state = (
    await call('get', entries + '/' + inbound.id + '/calendar').expect(200)
  ).body;
  await call(
    'delete',
    entries + '/' + inbound.id + '/calendar?expectedRevision=' + state.revision,
  ).expect(200);
  assert.equal((await read()).work.state, 'review');
  const freshPath =
    base + '/rounds/' + round + '/clients/' + fresh.clientId + '/work';
  const freshCommand = {
    ...command,
    requestId: randomUUID(),
    opportunityId: null,
    jobValue: '125',
    booking,
  };
  const freshWork = (
    await call('post', freshPath).send(freshCommand).expect(200)
  ).body;
  assert.ok(freshWork.opportunityId);
  await call('post', freshPath).send(freshCommand).expect(200);
  await create({
    variant: 'warm-lead',
    form: {
      ...form,
      firstName: 'Household',
      phone: '5145550163',
      email: 'household@example.test',
      jobType: 'Other service',
    },
    hedges: {},
  });
  await call(
    'post',
    base + '/rounds/' + round + '/clients/' + shared.clientId + '/work',
  )
    .send({ ...freshCommand, requestId: randomUUID() })
    .expect(409);
}
module.exports = { verifyCallbackWork };

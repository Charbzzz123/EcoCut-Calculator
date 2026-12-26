const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
async function verifyReminderSeries({
  app,
  admin,
  scope,
  ownerId,
  otherCompanyId,
  ownerToken,
  unknownToken,
}) {
  const call = (method, path, token = ownerToken) =>
    request(app.getHttpServer())[method](path).auth(token, { type: 'bearer' });
  const base = '/retention/postgres/companies/' + scope.companyId;
  const path = base + '/reminder-series';
  const template = {
    title: 'Synthetic monthly task',
    notes: 'Test only',
    frequency: 'monthly',
    interval: 1,
    assigneeId: ownerId,
    active: true,
  };
  const command = {
    requestId: randomUUID(),
    filter: null,
    token: null,
    dueOn: '2090-01-31',
    template,
  };
  await call('post', path)
    .send({
      ...command,
      requestId: randomUUID(),
      template: { ...template, assigneeId: randomUUID() },
    })
    .expect(409);
  const created = (await call('post', path).send(command).expect(200)).body;
  await call('post', path).send(command).expect(200);
  await call('post', path)
    .send({ ...command, dueOn: '2090-02-01' })
    .expect(409);
  await call('get', path, unknownToken).expect(403);
  await call('get', path.replace(scope.companyId, otherCompanyId)).expect(403);
  const list = async () =>
    (await call('get', base + '/reminders').expect(200)).body.filter(
      (r) => r.seriesId === created.id,
    );
  const complete = async (r) =>
    call('post', base + '/reminders/' + r.id)
      .send({
        requestId: randomUUID(),
        revision: r.revision,
        clientId: r.clientId,
        kind: r.kind,
        title: r.title,
        dueOn: r.dueOn,
        notes: r.notes,
        status: 'complete',
      })
      .expect(200);
  let items = await list();
  assert.equal(items.length, 1);
  await complete(items[0]);
  items = await list();
  assert.equal(items.length, 2);
  const feb = items.find((r) => r.status === 'pending');
  assert.equal(feb.dueOn, '2090-02-28');
  const update = {
    requestId: randomUUID(),
    revision: 1,
    template: { ...template, title: 'Updated future task' },
  };
  await call('post', path + '/' + created.id)
    .send(update)
    .expect(200);
  await call('post', path + '/' + created.id)
    .send(update)
    .expect(200);
  await call('post', path + '/' + created.id)
    .send({ ...update, requestId: randomUUID() })
    .expect(409);
  await complete(feb);
  items = await list();
  const mar = items.find((r) => r.status === 'pending');
  assert.equal(mar.dueOn, '2090-03-31');
  assert.equal(mar.title, 'Updated future task');
  await call('post', path + '/' + created.id)
    .send({
      requestId: randomUUID(),
      revision: 2,
      template: { ...template, active: false },
    })
    .expect(200);
  await complete(mar);
  assert.equal((await list()).length, 3);
  const secondOwner = randomUUID();
  await admin.query('INSERT INTO crm_access.users(id) VALUES($1)', [
    secondOwner,
  ]);
  await admin.query(
    "INSERT INTO crm_access.memberships(company_id,user_id,role) VALUES($1,$2,'owner')",
    [scope.companyId, secondOwner],
  );
  const leap = {
    ...command,
    requestId: randomUUID(),
    dueOn: '2092-02-29',
    template: {
      ...template,
      frequency: 'yearly',
      assigneeId: secondOwner,
      title: 'Leap anniversary',
    },
  };
  await call('post', path).send(leap).expect(200);
  const occurrences = async () =>
    (await call('get', base + '/reminders').expect(200)).body.filter(
      (r) => r.seriesId === leap.requestId,
    );
  assert.equal((await occurrences())[0].assigneeId, secondOwner);
  await admin.query(
    'UPDATE crm_access.memberships SET revoked_at=now() WHERE company_id=$1 AND user_id=$2',
    [scope.companyId, secondOwner],
  );
  await call('post', path)
    .send({ ...leap, requestId: randomUUID() })
    .expect(409);
  for (const due of [
    '2092-02-29',
    '2093-02-28',
    '2094-02-28',
    '2095-02-28',
    '2096-02-29',
  ]) {
    const pending = (await occurrences()).filter((r) => r.status === 'pending');
    assert.equal(pending.length, 1);
    assert.equal(pending[0].dueOn, due);
    assert.equal(pending[0].assigneeId, null);
    if (due !== '2096-02-29') await complete(pending[0]);
  }
  const missed = (
    await call('post', path)
      .send({
        ...command,
        requestId: randomUUID(),
        dueOn: '2000-01-01',
        template: { ...template, frequency: 'daily' },
      })
      .expect(200)
  ).body;
  const missedItems = async () =>
    (await call('get', base + '/reminders').expect(200)).body.filter(
      (r) => r.seriesId === missed.id,
    );
  const first = (await missedItems())[0];
  const finish = {
    requestId: randomUUID(),
    revision: first.revision,
    clientId: first.clientId,
    kind: first.kind,
    title: first.title,
    dueOn: first.dueOn,
    notes: first.notes,
    status: 'complete',
  };
  await Promise.all(
    [1, 2].map(() =>
      call('post', base + '/reminders/' + first.id)
        .send(finish)
        .expect(200),
    ),
  );
  const afterMissed = await missedItems();
  const today = (await admin.query('SELECT CURRENT_DATE::text AS today'))
    .rows[0].today;
  assert.equal(afterMissed.length, 2);
  assert.ok(afterMissed.find((r) => r.status === 'pending').dueOn > today);
  const form = {
    firstName: 'Bulk',
    lastName: 'Synthetic',
    address: 'Test Road',
    phone: '2025550136',
    email: 'bulk-series@example.test',
    jobType: 'Bulk series service',
    jobValue: '100',
  };
  const client = (
    await call('post', '/entries/postgres/companies/' + scope.companyId)
      .set('Idempotency-Key', randomUUID())
      .send({ variant: 'customer', form, hedges: {} })
      .expect(201)
  ).body;
  await admin.query(
    'UPDATE crm_entries.jobs SET execution=$3 WHERE company_id=$1 AND opportunity_id=$2',
    [
      scope.companyId,
      client.id,
      { status: 'completed', endedAt: '2025-06-10T12:00:00Z' },
    ],
  );
  const pref = (
    await call('get', base + '/clients/' + client.clientId).expect(200)
  ).body;
  await call('post', base + '/clients/' + client.clientId)
    .send({
      requestId: randomUUID(),
      revision: 0,
      preferences: { ...pref.preferences, permission: 'granted' },
      reason: 'Synthetic consent',
    })
    .expect(200);
  const filter = {
    from: '2025-01-01',
    to: '2025-12-31',
    service: form.jobType,
  };
  const preview = (
    await call('post', path + '/preview')
      .send({ filter })
      .expect(200)
  ).body;
  assert.deepEqual(preview.ids, [client.clientId]);
  const bulk = {
    requestId: randomUUID(),
    filter,
    token: preview.token,
    dueOn: '2090-01-01',
    template: { ...template, frequency: 'none' },
  };
  const bulkId = (await call('post', path).send(bulk).expect(200)).body.id;
  await call('post', path).send(bulk).expect(200);
  const all = (await call('get', base + '/reminders').expect(200)).body;
  assert.equal(all.filter((r) => r.seriesId === bulkId).length, 1);
  await call('post', base + '/clients/' + client.clientId)
    .send({
      requestId: randomUUID(),
      revision: 1,
      preferences: { ...pref.preferences, permission: 'denied' },
      reason: 'Synthetic change',
    })
    .expect(200);
  await call('post', path)
    .send({ ...bulk, requestId: randomUUID() })
    .expect(409);
  await call('post', path).send(bulk).expect(200);
  const final = (await call('get', base + '/reminders').expect(200)).body;
  assert.equal(final.filter((r) => r.clientId === client.clientId).length, 1);
  const refreshed = (
    await call('post', path + '/preview')
      .send({ filter })
      .expect(200)
  ).body;
  assert.equal(refreshed.excluded, 1);
  assert.deepEqual(refreshed.ids, []);
}
module.exports = { verifyReminderSeries };

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');

async function verifyFollowUps({
  app,
  scope,
  otherCompanyId,
  ownerToken,
  unknownToken,
  pool,
}) {
  const company = scope.companyId;
  const call = (method, path, token = ownerToken) =>
    request(app.getHttpServer())[method](path).auth(token, { type: 'bearer' });
  const entries = '/entries/postgres/companies/' + company;
  const path = '/follow-ups/postgres/companies/' + company;
  const created = (
    await call('post', entries)
      .set('Idempotency-Key', randomUUID())
      .send({
        variant: 'customer',
        form: {
          firstName: 'Follow',
          lastName: 'Up',
          address: 'Synthetic Street',
          phone: '5145550176',
          email: 'follow-up@example.test',
          jobType: 'Trim',
          jobValue: '100.00',
        },
        hedges: {},
      })
      .expect(201)
  ).body;
  const id = created.id;
  const change = (body, token = ownerToken, base = path) =>
    call('post', base + '/' + id, token).send(body);
  const initial = {
    requestId: randomUUID(),
    revision: 0,
    kind: 'create',
    action: 'Call for date',
    dueOn: '2027-01-15',
    notes: 'Ask about access',
  };
  await call('get', path, unknownToken).expect(403);
  await change(initial, unknownToken).expect(403);
  await change({ ...initial, dueOn: '2027-02-30' }).expect(400);
  await change({ ...initial, action: '' }).expect(400);
  const first = (await change(initial).expect(200)).body;
  assert.equal(first.revision, 1);
  assert.equal(first.dueOn, initial.dueOn);
  assert.deepEqual((await change(initial).expect(200)).body, first);
  await change({ ...initial, action: 'Different' }).expect(409);
  await change({ ...initial, requestId: randomUUID() }).expect(409);
  const other = '/follow-ups/postgres/companies/' + otherCompanyId;
  await change(initial, ownerToken, other).expect(403);
  await call('get', other + '/' + id + '/history').expect(403);
  const reschedule = {
    requestId: randomUUID(),
    revision: 1,
    kind: 'reschedule',
    action: 'Call tomorrow',
    dueOn: '2027-01-16',
    notes: 'Left a note',
  };
  const results = await Promise.all([
    change(reschedule),
    change({
      ...reschedule,
      requestId: randomUUID(),
      action: 'Another action',
    }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const winner = results.find((r) => r.status === 200).body;
  assert.equal(winner.revision, 2);
  const complete = { requestId: randomUUID(), revision: 2, kind: 'complete' };
  const completed = (await change(complete).expect(200)).body;
  assert.equal(completed.revision, 3);
  assert.equal(completed.action, winner.action);
  assert.deepEqual((await change(complete).expect(200)).body, completed);
  const history = (await call('get', path + '/' + id + '/history').expect(200))
    .body;
  assert.deepEqual(
    history.records.map((r) => r.kind),
    ['complete', 'reschedule', 'create'],
  );
  assert.equal(history.records[2].notes, initial.notes);
  const older = (
    await call('get', path + '/' + id + '/history?before=2').expect(200)
  ).body;
  assert.deepEqual(
    older.records.map((r) => r.revision),
    [1],
  );
  let cursor = null,
    found;
  do {
    const page = (
      await call(
        'get',
        path +
          '?limit=100' +
          (cursor ? '&after=' + encodeURIComponent(cursor) : ''),
      ).expect(200)
    ).body;
    found = page.records.find((r) => r.id === id) || found;
    cursor = page.nextCursor;
  } while (cursor && !found);
  assert.equal(found.kind, 'complete');
  assert.equal(found.revision, 3);
  const again = (
    await change({ ...initial, requestId: randomUUID(), revision: 3 }).expect(
      200,
    )
  ).body;
  assert.equal(again.revision, 4);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query('SET LOCAL ROLE ecogrand_runtime');
    await db.query(
      "SELECT set_config('crm.company_id',$1,true),set_config('crm.identity_issuer',$2,true),set_config('crm.identity_subject',$3,true)",
      [otherCompanyId, scope.issuer, scope.subject],
    );
    const hidden = await db.query(
      'SELECT count(*)::int AS n FROM crm_entries.follow_up_events WHERE company_id=$1',
      [company],
    );
    assert.equal(hidden.rows[0].n, 0);
    await db.query('ROLLBACK');
  } finally {
    db.release();
  }
}
module.exports = { verifyFollowUps };

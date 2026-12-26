const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const request = require('supertest');
async function verifyRetentionMetrics({
  app,
  admin,
  scope,
  ownerId,
  otherCompanyId,
  ownerToken,
  unknownToken,
}) {
  const base =
    '/dashboard/postgres/companies/' + scope.companyId + '/retention/metrics';
  const query =
    '?priorFrom=1980-01-01&priorTo=1980-12-31&from=1981-01-01&to=1981-12-31&service=Metrics%20synthetic';
  const get = (path, token = ownerToken) =>
    request(app.getHttpServer()).get(path).auth(token, { type: 'bearer' });
  await get(base + query, unknownToken).expect(403);
  await get(base.replace(scope.companyId, otherCompanyId) + query).expect(403);
  await get(base + query.replace('1980-12-31', '1981-01-01')).expect(400);
  await get(base + query.replace('1980-01-01', '1980-02-30')).expect(400);
  const empty = (
    await get(
      base +
        '?priorFrom=1900-01-01&priorTo=1900-12-31&from=1901-01-01&to=1901-12-31',
    ).expect(200)
  ).body;
  assert.equal(empty.returningRate, null);
  async function client(name) {
    const id = randomBytes(32).toString('hex');
    await admin.query(
      'INSERT INTO crm_entries.clients(company_id,id,legacy_key,contact) VALUES($1,$2,$3,$4)',
      [
        scope.companyId,
        id,
        'metrics:' + id,
        { firstName: name, lastName: 'Synthetic' },
      ],
    );
    return id;
  }
  async function job(clientId, year, booking, service = 'Metrics synthetic') {
    const id = randomUUID();
    await admin.query(
      `INSERT INTO crm_entries.opportunities(company_id,id,client_id,sales_status,created_at,status_changed_at,legacy_entry)
      SELECT company_id,$2,id,'accepted',now(),now(),
        jsonb_build_object('id',$2::text,'createdAt',now(),'variant','warm-lead',
          'hedges','{}'::jsonb,'form',contact || jsonb_build_object('jobType',$4::text))
      FROM crm_entries.clients WHERE company_id=$1 AND id=$3`,
      [scope.companyId, id, clientId, service],
    );
    await admin.query(
      'INSERT INTO crm_entries.jobs(company_id,opportunity_id,execution,calendar) VALUES($1,$2,$3,$4)',
      [
        scope.companyId,
        id,
        year
          ? { status: 'completed', endedAt: year + '-06-10T12:00:00Z' }
          : null,
        booking
          ? { start: '1981-07-01T12:00:00Z', end: '1981-07-01T13:00:00Z' }
          : null,
      ],
    );
    return id;
  }
  const a = await client('A'),
    b = await client('B'),
    c = await client('C');
  await job(a, 1980);
  await job(b, 1980);
  await job(a, 1981);
  await job(a, 1981);
  await job(c, 1981);
  await job(b, 1981, false, 'Unrelated');
  const converted = await job(a, null, true);
  await job(c, null, true);
  const round = randomUUID(),
    round2 = randomUUID();
  for (const id of [round, round2])
    await admin.query(
      `INSERT INTO crm_entries.callback_rounds(company_id,id,name,from_on,to_on,service,request_id,command,actor_id,created_at)
    VALUES($1,$2,'Metrics','1980-01-01','1980-12-31','Metrics synthetic',$3,'{}',$4,'1981-01-01T12:00:00Z')`,
      [scope.companyId, id, randomUUID(), ownerId],
    );
  for (const [r, id] of [
    [round, a],
    [round, c],
    [round2, a],
  ])
    await admin.query(
      'INSERT INTO crm_entries.callback_members(company_id,round_id,client_id) VALUES($1,$2,$3)',
      [scope.companyId, r, id],
    );
  async function outcome(id, revision, result, advance) {
    await admin.query(
      `INSERT INTO crm_entries.callback_outcomes(company_id,round_id,client_id,revision,request_id,outcome,note,command,actor_id,recorded_at)
      VALUES($1,$2,$3,$4,$5,$6,'Synthetic',$7,$8,'1981-02-01T12:00:00Z')`,
      [
        scope.companyId,
        round,
        id,
        revision,
        randomUUID(),
        result,
        { advance },
        ownerId,
      ],
    );
  }
  await outcome(a, 1, 'interested', true);
  await outcome(a, 2, 'no-answer', false);
  await outcome(a, 3, 'interested', true);
  await outcome(c, 1, 'no-answer', true);
  await admin.query(
    `INSERT INTO crm_entries.callback_work(company_id,round_id,client_id,opportunity_id,booked,request_id,command,actor_id)
    VALUES($1,$2,$3,$4,true,$5,$6,$7)`,
    [
      scope.companyId,
      round,
      a,
      converted,
      randomUUID(),
      { booking: { start: '1981-07-01T12:00:00Z' } },
      ownerId,
    ],
  );
  const report = (await get(base + query).expect(200)).body;
  assert.deepEqual(report.counts, {
    prior: 2,
    current: 2,
    returning: 1,
    selected: 2,
    attempted: 2,
    reached: 1,
    interested: 1,
    callbackBooked: 1,
    independentBooked: 1,
  });
  assert.equal(report.returningRate, 0.5);

  // A second returner changes both cohorts. A's extra visit still counts once.
  const d = await client('D');
  await job(d, 1980);
  await job(d, 1981);
  const expanded = (await get(base + query).expect(200)).body;
  assert.deepEqual(expanded.counts, {
    ...report.counts,
    prior: 3,
    current: 3,
    returning: 2,
  });
  assert.equal(expanded.returningRate, 2 / 3);

  // Move the linked job out of the report, cancel it, then bring it back.
  for (const year of [1982, null, 1981]) {
    await admin.query(
      'UPDATE crm_entries.jobs SET calendar=$3 WHERE company_id=$1 AND opportunity_id=$2',
      [
        scope.companyId,
        converted,
        year
          ? { start: year + '-07-01T12:00:00Z', end: year + '-07-01T13:00:00Z' }
          : null,
      ],
    );
    const changed = (await get(base + query).expect(200)).body;
    assert.deepEqual(changed.counts, {
      ...expanded.counts,
      callbackBooked: year === 1981 ? 1 : 0,
    });
    assert.equal(changed.returningRate, 2 / 3);
  }
}
module.exports = { verifyRetentionMetrics };

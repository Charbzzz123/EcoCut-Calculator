const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const request = require('supertest');
async function verifyRetentionDashboard({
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
  const base = '/dashboard/postgres/companies/' + scope.companyId;
  const read = async () => (await call('get', base).expect(200)).body.retention;
  const save = async (body) =>
    (
      await call('post', base + '/retention/settings')
        .send(body)
        .expect(200)
    ).body;
  const initial = await read();
  assert.equal(initial.settings.months, 12);
  await call('get', base, unknownToken).expect(403);
  await call(
    'get',
    base.replace(scope.companyId, otherCompanyId) + '/retention?kind=inactive',
  ).expect(403);
  const config = {
    requestId: randomUUID(),
    revision: initial.settings.revision,
    months: 1,
    timeZone: 'America/Toronto',
  };
  await save(config);
  await save(config);
  const otherSettings = await admin.query(
    'SELECT 1 FROM crm_entries.inactivity_settings WHERE company_id=$1',
    [otherCompanyId],
  );
  assert.equal(otherSettings.rowCount, 0);
  await call('post', base + '/retention/settings')
    .send({ ...config, months: 2 })
    .expect(409);
  await call('post', base + '/retention/settings')
    .send({
      ...config,
      requestId: randomUUID(),
      revision: 1,
      timeZone: 'Invalid/Zone',
    })
    .expect(400);
  const before = await read();
  const dates = (
    await admin.query(`SELECT (timezone('America/Toronto',statement_timestamp())::date-interval '1 month')::date::text AS boundary,
    (timezone('America/Toronto',statement_timestamp())::date-interval '1 month'+interval '1 day')::date::text AS recent,
    timezone('America/Toronto',statement_timestamp())::date::text AS today`)
  ).rows[0];
  const ids = [];
  async function client(name, ended) {
    const id = randomBytes(32).toString('hex');
    await admin.query(
      'INSERT INTO crm_entries.clients(company_id,id,legacy_key,contact) VALUES($1,$2,$3,$4)',
      [
        scope.companyId,
        id,
        'dashboard:' + id,
        { firstName: name, lastName: 'Synthetic' },
      ],
    );
    if (ended) {
      const job = randomUUID();
      await admin.query(
        "INSERT INTO crm_entries.opportunities(company_id,id,client_id,sales_status,created_at,status_changed_at,legacy_entry) VALUES($1,$2,$3,'accepted',now(),now(),$4)",
        [
          scope.companyId,
          job,
          id,
          {
            id: job,
            createdAt: new Date().toISOString(),
            variant: 'warm-lead',
            hedges: {},
            form: { firstName: name, lastName: 'Synthetic', jobType: 'Trim' },
          },
        ],
      );
      await admin.query(
        'INSERT INTO crm_entries.jobs(company_id,opportunity_id,execution) VALUES($1,$2,$3)',
        [
          scope.companyId,
          job,
          {
            status: 'completed',
            endedAt: ended === 'invalid' ? 'invalid' : ended + 'T16:00:00Z',
          },
        ],
      );
    }
    return id;
  }
  for (let i = 0; i < 27; i++)
    ids.push(await client('Boundary ' + i, dates.boundary));
  const recent = await client('Recent', dates.recent),
    missing = await client('Missing', 'invalid');
  const contacted = await client('Contacted', dates.boundary),
    attempted = await client('Attempted', dates.boundary);
  const round = randomUUID();
  await admin.query(
    `INSERT INTO crm_entries.callback_rounds(company_id,id,name,from_on,to_on,request_id,command,actor_id)
    VALUES($1,$2,'Dashboard fixture','2000-01-01','2100-01-01',$3,'{}',$4)`,
    [scope.companyId, round, randomUUID(), ownerId],
  );
  for (const [id, outcome] of [
    [contacted, 'interested'],
    [attempted, 'interested'],
  ]) {
    await admin.query(
      'INSERT INTO crm_entries.callback_members(company_id,round_id,client_id) VALUES($1,$2,$3)',
      [scope.companyId, round, id],
    );
    await admin.query(
      `INSERT INTO crm_entries.callback_outcomes(company_id,round_id,client_id,revision,request_id,outcome,note,command,actor_id)
      VALUES($1,$2,$3,1,$4,$5,'Synthetic','{}',$6)`,
      [scope.companyId, round, id, randomUUID(), outcome, ownerId],
    );
  }
  await admin.query(
    `INSERT INTO crm_entries.callback_outcomes(company_id,round_id,client_id,revision,request_id,outcome,note,command,actor_id)
    VALUES($1,$2,$3,2,$4,'no-answer','Corrected synthetic result','{}',$5)`,
    [scope.companyId, round, attempted, randomUUID(), ownerId],
  );
  const reminder = base.replace('/dashboard/', '/retention/') + '/reminders/';
  for (const dueOn of [dates.today, '2000-01-01'])
    await call('post', reminder + randomUUID())
      .send({
        requestId: randomUUID(),
        revision: 0,
        clientId: null,
        kind: 'task',
        title: 'Dashboard task',
        dueOn,
        notes: '',
        status: 'pending',
      })
      .expect(200);
  const after = await read();
  assert.equal(after.inactivity.inactive, before.inactivity.inactive + 28);
  assert.equal(after.inactivity.missing, before.inactivity.missing + 1);
  assert.equal(after.due.today, before.due.today + 1);
  assert.equal(after.due.overdue, before.due.overdue + 1);
  for (const kind of ['today', 'overdue']) {
    const page = (
      await call('get', base + '/retention?kind=' + kind).expect(200)
    ).body;
    assert.ok(Array.isArray(page.records));
    assert.ok(page.records.every((r) => r.lastOn && r.name));
  }
  const pages = async (kind) => {
    const rows = [];
    let cursor = null;
    do {
      const p = (
        await call(
          'get',
          base + '/retention?kind=' + kind + (cursor ? '&after=' + cursor : ''),
        ).expect(200)
      ).body;
      rows.push(...p.records);
      cursor = p.nextCursor;
    } while (cursor);
    return rows;
  };
  const inactive = await pages('inactive');
  for (const id of [...ids, attempted])
    assert.ok(inactive.some((r) => r.id === id));
  for (const id of [recent, contacted, missing])
    assert.ok(!inactive.some((r) => r.id === id));
  assert.ok((await pages('missing')).some((r) => r.id === missing));
  await save({ ...config, requestId: randomUUID(), revision: 1, months: null });
  assert.equal((await read()).inactivity, null);
  assert.equal((await pages('inactive')).length, 0);
  await save({
    ...config,
    requestId: randomUUID(),
    revision: 2,
    months: 12,
    timeZone: 'UTC',
  });
}
module.exports = { verifyRetentionDashboard };

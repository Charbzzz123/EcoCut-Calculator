const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');

async function verifyOpportunityCreation({
  app,
  admin,
  scope,
  ownerId,
  ownerToken,
  unknownToken,
  wrongAudienceToken,
  otherCompanyId,
  importedClient,
  pool,
}) {
  const companyId = scope.companyId;
  const body = {
    variant: 'warm-lead',
    form: {
      firstName: 'New',
      lastName: 'Client',
      address: '3 Creation Street',
      phone: '(514) 555-0190',
      email: 'new-creation@example.test',
      jobType: 'Trim',
      jobValue: '125.00',
    },
    hedges: {
      'hedge-1': { state: 'trim', trim: { mode: 'custom', inside: true } },
      'hedge-2': { state: 'none' },
    },
  };
  const post = (token = ownerToken, id = companyId, key) => {
    const call = request(app.getHttpServer())
      .post(`/entries/postgres/companies/${id}`)
      .set('x-operator-role', 'owner');
    if (token) call.auth(token, { type: 'bearer' });
    return key ? call.set('Idempotency-Key', key) : call;
  };
  const read = (path) =>
    request(app.getHttpServer()).get(path).auth(ownerToken, { type: 'bearer' });
  const restoreOwner = (id) =>
    admin.query(
      "UPDATE crm_access.memberships SET role = 'owner', revoked_at = NULL WHERE company_id = $1 AND user_id = $2",
      [id, ownerId],
    );
  const key = randomUUID();
  await post(null, companyId, key).send(body).expect(401);
  await post(wrongAudienceToken, companyId, key).send(body).expect(401);
  await post(unknownToken, companyId, key).send(body).expect(403);
  await post(ownerToken, companyId, key).send(body).expect(403);
  await post(ownerToken, otherCompanyId, key).send(body).expect(403);
  await restoreOwner(companyId);
  await post().send(body).expect(400);
  await post(ownerToken, companyId, 'invalid').send(body).expect(400);
  const submit = (payload = body, idempotencyKey = randomUUID()) =>
    post(ownerToken, companyId, idempotencyKey).send(payload);
  await submit({ ...body, calendar: {} }, key).expect(400);
  await submit({ ...body, execution: {} }, key).expect(400);
  await submit({ ...body, form: { ...body.form, lastName: ' ' } }, key).expect(
    400,
  );
  await submit(
    { ...body, form: { ...body.form, lastName: '\ud800' } },
    key,
  ).expect(400);
  await submit(
    { ...body, hedges: { bad: { state: 'trim', trim: { mode: 'bad' } } } },
    key,
  ).expect(400);
  await submit({ ...body, clientId: 'f'.repeat(64) }, key).expect(404);

  const whenReordered = {
    hedges: {
      'hedge-2': body.hedges['hedge-2'],
      'hedge-1': body.hedges['hedge-1'],
    },
    form: { ...body.form, firstName: ' New ' },
    variant: body.variant,
  };
  const results = await Promise.all([
    submit(body, key),
    submit(whenReordered, key),
  ]);
  assert.deepEqual(
    results.map(({ status }) => status),
    [201, 201],
  );
  const lead = results[0].body;
  assert.deepEqual(results[1].body, lead);
  assert.equal(lead.salesStatus, 'open');
  assert.equal(lead.acceptedAt, null);
  assert.equal(lead.displayLabel, 'New Client - Trim');
  await submit({ ...body, followUpNote: 'Changed intent' }, key).expect(409);
  const stores = await admin.query(
    `SELECT o.id, j.opportunity_id AS job_id
     FROM crm_entries.opportunities AS o
     LEFT JOIN crm_entries.jobs AS j ON (j.company_id, j.opportunity_id) = (o.company_id, o.id)
     WHERE o.company_id = $1 AND o.client_id = $2`,
    [companyId, lead.clientId],
  );
  assert.deepEqual(stores.rows, [{ id: lead.id, job_id: null }]);

  const accepted = (await submit({ ...body, variant: 'customer' }).expect(201))
    .body;
  assert.equal(accepted.clientId, lead.clientId);
  assert.equal(accepted.salesStatus, 'accepted');
  assert.equal(accepted.acceptedAt, accepted.createdAt);
  const job = await admin.query(
    'SELECT calendar, execution FROM crm_entries.jobs WHERE company_id = $1 AND opportunity_id = $2',
    [companyId, accepted.id],
  );
  assert.deepEqual(job.rows, [{ calendar: null, execution: null }]);
  const { clientId: acceptedClientId, ...entry } = accepted;
  await read(`/entries/postgres/companies/${companyId}/${accepted.id}`).expect(
    200,
    entry,
  );
  const clientDetail = (
    await read(
      `/clients/postgres/companies/${companyId}/${acceptedClientId}`,
    ).expect(200)
  ).body;
  assert.equal(clientDetail.jobsCount, 2);
  assert.equal(clientDetail.openOpportunityCount, 1);
  assert.equal(clientDetail.toScheduleCount, 1);

  const importedForm = {
    ...body.form,
    ...importedClient.contact,
    email: importedClient.contact.email.toUpperCase(),
  };
  const imported = (await submit({ ...body, form: importedForm }).expect(201))
    .body;
  assert.equal(imported.clientId, importedClient.id);
  await submit({
    ...body,
    form: { ...importedForm, firstName: 'Different' },
  }).expect(409);
  const linked = (
    await submit({
      ...body,
      clientId: importedClient.id,
      form: { ...importedForm, address: 'Second job location' },
    }).expect(201)
  ).body;
  assert.equal(linked.clientId, importedClient.id);
  assert.equal(linked.form.address, 'Second job location');
  const canonical = (
    await read(
      `/clients/postgres/companies/${companyId}/${importedClient.id}`,
    ).expect(200)
  ).body;
  assert.equal(canonical.address, importedClient.contact.address);

  await restoreOwner(otherCompanyId);
  await post(ownerToken, otherCompanyId, randomUUID())
    .send({ ...body, clientId: lead.clientId })
    .expect(404);
  const other = (
    await post(ownerToken, otherCompanyId, key)
      .send({
        ...body,
        form: { ...body.form, address: 'Other company location' },
      })
      .expect(201)
  ).body;
  assert.notEqual(other.id, lead.id);
  assert.equal(other.clientId, lead.clientId);
  await submit(body, key).expect(201, lead);

  const pendingCompanyId = randomUUID();
  await admin.query(
    "INSERT INTO crm_access.companies VALUES ($1, 'test-pending', 'Pending company')",
    [pendingCompanyId],
  );
  await admin.query(
    "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'owner')",
    [pendingCompanyId, ownerId],
  );
  await post(ownerToken, pendingCompanyId, randomUUID()).send(body).expect(409);

  const failedKey = randomUUID();
  const newEmail = 'rollback-creation@example.test';
  const draft = {
    ...body,
    variant: 'customer',
    form: { ...body.form, email: newEmail },
  };
  await admin.query(`
    CREATE FUNCTION crm_entries.reject_fixture_job() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN RAISE EXCEPTION 'Fixture rejects job creation'; END $$;
    CREATE TRIGGER reject_fixture_job BEFORE INSERT ON crm_entries.jobs
    FOR EACH ROW EXECUTE FUNCTION crm_entries.reject_fixture_job();
  `);
  try {
    await submit(draft, failedKey).expect(500);
    const rolledBack = await admin.query(
      `SELECT
         (SELECT count(*)::int FROM crm_entries.clients WHERE company_id = $1 AND legacy_key = $2) AS clients,
         (SELECT count(*)::int FROM crm_entries.opportunities WHERE company_id = $1 AND creation_request_id = $3) AS opportunities`,
      [companyId, newEmail, failedKey],
    );
    assert.deepEqual(rolledBack.rows, [{ clients: 0, opportunities: 0 }]);
  } finally {
    await admin.query('DROP TRIGGER reject_fixture_job ON crm_entries.jobs');
  }
  await submit(draft, failedKey).expect(201);

  const runtime = await pool.connect();
  try {
    for (const [sql, values] of [
      [
        'INSERT INTO crm_entries.jobs (company_id, opportunity_id) VALUES ($1, $2)',
        [companyId, lead.id],
      ],
      [
        "INSERT INTO crm_entries.clients (company_id, id, legacy_key, contact) VALUES ($1, $2, 'foreign-fixture', '{}'::jsonb)",
        [otherCompanyId, 'f'.repeat(64)],
      ],
    ]) {
      await runtime.query('BEGIN');
      try {
        await runtime.query('SET LOCAL ROLE ecogrand_runtime');
        await runtime.query(
          `SELECT set_config('crm.company_id', $1, true),
                  set_config('crm.identity_issuer', $2, true),
                  set_config('crm.identity_subject', $3, true)`,
          [companyId, scope.issuer, scope.subject],
        );
        await assert.rejects(runtime.query(sql, values), { code: '42501' });
      } finally {
        await runtime.query('ROLLBACK');
      }
    }
  } finally {
    runtime.release();
  }
}

module.exports = { verifyOpportunityCreation };

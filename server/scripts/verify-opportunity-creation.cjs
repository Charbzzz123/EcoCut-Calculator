const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
const {
  verifyBookingConfirmation,
} = require('./verify-booking-confirmation.cjs');
const { verifyLocalCalendar } = require('./verify-local-calendar.cjs');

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
  calendarVerifications,
  calendarRequests,
  calendarFixture,
  issueToken,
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
    form: {
      ...body.form,
      firstName: 'Rollback',
      address: '21 Synthetic Rollback Road',
      phone: '4385550196',
      email: newEmail,
    },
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
    for (const [sql, values, code = '42501'] of [
      [
        "UPDATE crm_entries.opportunities SET sales_status = 'accepted' WHERE company_id = $1 AND id = $2",
        [companyId, lead.id],
        '23514',
      ],
      [
        "UPDATE crm_entries.opportunities SET legacy_entry = jsonb_set(legacy_entry, '{form,email}', to_jsonb('overwrite@example.test'::text)) WHERE company_id = $1 AND id = $2",
        [companyId, lead.id],
        '23514',
      ],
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
        await assert.rejects(runtime.query(sql, values), { code });
      } finally {
        await runtime.query('ROLLBACK');
      }
    }
  } finally {
    runtime.release();
  }

  const accept = (id, token = ownerToken, targetCompany = companyId) => {
    const call = request(app.getHttpServer())
      .post(`/entries/postgres/companies/${targetCompany}/${id}/accept`)
      .set('x-operator-role', 'owner');
    return token ? call.auth(token, { type: 'bearer' }) : call;
  };
  await accept(lead.id, null).expect(401);
  await accept(lead.id, wrongAudienceToken).expect(401);
  await accept(lead.id, unknownToken).expect(403);
  await accept(lead.id, ownerToken, otherCompanyId).expect(404);
  await accept(other.id, ownerToken, companyId).expect(404);
  await admin.query(
    'UPDATE crm_access.memberships SET revoked_at = now() WHERE company_id = $1 AND user_id = $2',
    [otherCompanyId, ownerId],
  );
  await accept(other.id, ownerToken, otherCompanyId).expect(403);

  await admin.query(
    'CREATE TRIGGER reject_fixture_job BEFORE INSERT ON crm_entries.jobs FOR EACH ROW EXECUTE FUNCTION crm_entries.reject_fixture_job()',
  );
  try {
    await accept(lead.id).expect(500);
    const { clientId: ignored, ...openEntry } = lead;
    assert.equal(ignored, acceptedClientId);
    await read(`/entries/postgres/companies/${companyId}/${lead.id}`).expect(
      200,
      openEntry,
    );
  } finally {
    await admin.query('DROP TRIGGER reject_fixture_job ON crm_entries.jobs');
  }

  const both = await Promise.all([accept(lead.id), accept(lead.id)]);
  assert.deepEqual(
    both.map(({ status }) => status),
    [200, 200],
  );
  const converted = both[0].body;
  assert.deepEqual(both[1].body, converted);
  assert.equal(converted.salesStatus, 'accepted');
  assert.equal(converted.acceptedAt, converted.salesStatusChangedAt);
  assert.equal(converted.createdAt, lead.createdAt);
  assert.deepEqual(converted.form, lead.form);
  const createdJobs = await admin.query(
    'SELECT calendar, execution FROM crm_entries.jobs WHERE company_id = $1 AND opportunity_id = $2',
    [companyId, lead.id],
  );
  assert.deepEqual(createdJobs.rows, [{ calendar: null, execution: null }]);
  await accept(lead.id).expect(200, converted);
  await submit(body, key).expect(201, lead);
  const convertedClient = (
    await read(
      `/clients/postgres/companies/${companyId}/${lead.clientId}`,
    ).expect(200)
  ).body;
  assert.equal(convertedClient.openOpportunityCount, 0);
  assert.equal(convertedClient.toScheduleCount, 2);

  const patch = (
    entryId,
    salesStatus,
    token = ownerToken,
    targetCompany = companyId,
  ) => {
    const call = request(app.getHttpServer())
      .patch(
        `/entries/postgres/companies/${targetCompany}/${entryId}/sales-status`,
      )
      .send({ salesStatus });
    return token ? call.auth(token, { type: 'bearer' }) : call;
  };
  await patch(lead.id, 'open', null).expect(401);
  await patch(lead.id, 'open', unknownToken).expect(403);
  await patch(other.id, 'open').expect(404);
  await patch(other.id, 'open', ownerToken, otherCompanyId).expect(403);
  await patch(lead.id, 'invalid').expect(400);

  const reopened = (await patch(lead.id, 'open').expect(200)).body;
  assert.equal(reopened.salesStatus, 'open');
  assert.equal(reopened.acceptedAt, null);
  await patch(lead.id, 'open').expect(200, reopened);
  const closedRequests = await Promise.all([
    patch(lead.id, 'not-proceeding'),
    patch(lead.id, 'not-proceeding'),
  ]);
  assert.deepEqual(
    closedRequests.map(({ status }) => status),
    [200, 200],
  );
  assert.deepEqual(closedRequests[0].body, closedRequests[1].body);
  assert.equal(closedRequests[0].body.salesStatus, 'not-proceeding');
  await accept(lead.id).expect(409);
  await patch(lead.id, 'open').expect(200);
  await patch(lead.id, 'accepted').expect(200);
  const retained = await admin.query(
    'SELECT calendar, execution FROM crm_entries.jobs WHERE company_id = $1 AND opportunity_id = $2',
    [companyId, lead.id],
  );
  assert.deepEqual(retained.rows, createdJobs.rows);

  await admin.query(
    `INSERT INTO crm_crew.history (company_id, id, employee_id, job_id, hours_worked, status, legacy_record)
     SELECT company_id, 'sales-outcome-fixture', id, $2, 0, 'scheduled', '{}'::jsonb
     FROM crm_crew.roster WHERE company_id = $1 ORDER BY id LIMIT 1`,
    [companyId, lead.id],
  );
  await patch(lead.id, 'open').expect(409);
  await admin.query(
    "UPDATE crm_crew.history SET status = 'cancelled' WHERE company_id = $1 AND id = 'sales-outcome-fixture'",
    [companyId],
  );
  await patch(lead.id, 'not-proceeding').expect(200);
  const history = await admin.query(
    "SELECT job_id, status FROM crm_crew.history WHERE company_id = $1 AND id = 'sales-outcome-fixture'",
    [companyId],
  );
  assert.deepEqual(history.rows, [{ job_id: lead.id, status: 'cancelled' }]);

  const scheduled = {
    start: '2026-08-17T12:00:00Z',
    end: '2026-08-17T13:00:00Z',
  };
  await admin.query(
    'UPDATE crm_entries.jobs SET calendar = $3 WHERE company_id = $1 AND opportunity_id = $2',
    [companyId, accepted.id, scheduled],
  );
  await admin.query(
    "UPDATE crm_entries.opportunities SET sales_status = 'open', accepted_at = NULL WHERE company_id = $1 AND id = $2",
    [companyId, accepted.id],
  );
  const reaccepted = (await accept(accepted.id).expect(200)).body;
  assert.deepEqual(reaccepted.calendar, scheduled);
  await patch(accepted.id, 'open').expect(409);
  await patch(accepted.id, 'not-proceeding').expect(409);
  const closed = (await submit(body).expect(201)).body;
  await admin.query(
    "UPDATE crm_entries.opportunities SET sales_status = 'not-proceeding' WHERE company_id = $1 AND id = $2",
    [companyId, closed.id],
  );
  await accept(closed.id).expect(409);

  await admin.query(
    "UPDATE crm_entries.opportunities SET sales_status = 'open', accepted_at = NULL WHERE company_id = $1 AND id = $2",
    [companyId, accepted.id],
  );
  for (const status of ['running', 'completed']) {
    await admin.query(
      'UPDATE crm_entries.jobs SET execution = $3 WHERE company_id = $1 AND opportunity_id = $2',
      [companyId, accepted.id, { status }],
    );
    await accept(accepted.id).expect(409);
    await patch(accepted.id, 'not-proceeding').expect(409);
  }

  let cancelRevision = (
    await read(
      `/entries/postgres/companies/${companyId}/${accepted.id}/calendar`,
    ).expect(200)
  ).body.revision;
  const cancel = (
    id,
    token = ownerToken,
    targetCompany = companyId,
    expectedRevision = cancelRevision,
  ) => {
    const call = request(app.getHttpServer())
      .delete(`/entries/postgres/companies/${targetCompany}/${id}/calendar`)
      .set('x-operator-role', 'owner');
    if (expectedRevision !== null) call.query({ expectedRevision });
    return token ? call.auth(token, { type: 'bearer' }) : call;
  };
  await cancel(accepted.id, null).expect(401);
  await cancel(accepted.id, unknownToken).expect(403);
  await cancel(other.id).expect(404);
  await cancel(accepted.id, ownerToken, otherCompanyId).expect(403);
  await cancel(accepted.id, ownerToken, companyId, null).expect(400);
  await cancel(accepted.id, ownerToken, companyId, null)
    .query('expectedRevision=1&expectedRevision=2')
    .expect(400);
  await cancel(accepted.id).expect(409);

  await admin.query(
    "UPDATE crm_entries.opportunities SET sales_status = 'accepted', accepted_at = status_changed_at WHERE company_id = $1 AND id = $2",
    [companyId, accepted.id],
  );
  const future = { start: '2099-08-17T12:00:00Z', end: '2099-08-17T13:00:00Z' };
  const setBooking = async (calendar) => {
    const { rows } = await admin.query(
      `UPDATE crm_entries.jobs SET calendar = $3, execution = NULL
       WHERE company_id = $1 AND opportunity_id = $2
       RETURNING calendar_revision::text AS revision`,
      [companyId, accepted.id, calendar],
    );
    cancelRevision = rows[0].revision;
  };
  await setBooking(scheduled);
  await cancel(accepted.id).expect(409);
  const linkedBooking = { ...future, eventId: 'test-provider-event' };
  await setBooking(linkedBooking);
  const verify = (id, token = ownerToken) => {
    const call = request(app.getHttpServer()).get(
      `/entries/postgres/companies/${companyId}/${id}/calendar/verification`,
    );
    return token ? call.auth(token, { type: 'bearer' }) : call;
  };
  await verify(accepted.id, null).expect(401);
  await verify(accepted.id, unknownToken).expect(403);
  await verify(other.id).expect(404);
  await verify(lead.id).expect(409);
  assert.deepEqual(calendarVerifications, []);
  await verify(accepted.id).expect(200, { verified: true });
  assert.deepEqual(calendarVerifications, [
    [companyId, accepted.id, linkedBooking],
  ]);
  await cancel(accepted.id).expect(409);
  assert.equal(calendarVerifications.length, 1);
  const afterRejected = (
    await read(
      `/entries/postgres/companies/${companyId}/${accepted.id}`,
    ).expect(200)
  ).body;
  assert.deepEqual(afterRejected.calendar, linkedBooking);
  await verifyBookingConfirmation({
    app,
    admin,
    scope,
    ownerId,
    ownerToken,
    otherCompanyId,
    issueToken,
    entryId: accepted.id,
    unrelatedEntryId: lead.id,
    booking: linkedBooking,
    setBooking,
    calendarFixture,
  });

  await setBooking(future);
  await admin.query(
    "UPDATE crm_crew.history SET status = 'scheduled', job_id = $2 WHERE company_id = $1 AND id = 'sales-outcome-fixture'",
    [companyId, accepted.id],
  );
  await cancel(accepted.id).expect(409);
  await admin.query(
    "UPDATE crm_crew.history SET status = 'cancelled' WHERE company_id = $1 AND id = 'sales-outcome-fixture'",
    [companyId],
  );

  await admin.query(
    'CREATE TRIGGER reject_fixture_booking_update BEFORE UPDATE OF calendar ON crm_entries.jobs FOR EACH ROW EXECUTE FUNCTION crm_entries.reject_fixture_job()',
  );
  try {
    await cancel(accepted.id).expect(500);
    const afterFailure = (
      await read(
        `/entries/postgres/companies/${companyId}/${accepted.id}`,
      ).expect(200)
    ).body;
    assert.deepEqual(afterFailure.calendar, future);
    await read(
      `/entries/postgres/companies/${companyId}/${accepted.id}/calendar`,
    ).expect(200, { calendar: future, revision: cancelRevision });
  } finally {
    await admin.query(
      'DROP TRIGGER reject_fixture_booking_update ON crm_entries.jobs',
    );
  }
  await patch(accepted.id, 'open').expect(409);
  const cancellations = await Promise.all([
    cancel(accepted.id),
    cancel(accepted.id),
  ]);
  assert.deepEqual(
    cancellations.map(({ status }) => status),
    [200, 200],
  );
  assert.deepEqual(cancellations[0].body, cancellations[1].body);
  assert.equal(cancellations[0].body.calendar, undefined);
  assert.equal(cancellations[0].body.salesStatus, 'accepted');
  assert.equal(cancellations[0].body.acceptedAt, afterRejected.acceptedAt);
  await patch(accepted.id, 'open').expect(200);
  const afterReopening = await admin.query(
    "SELECT j.calendar, h.status FROM crm_entries.jobs j JOIN crm_crew.history h ON (h.company_id, h.job_id) = (j.company_id, j.opportunity_id) WHERE j.company_id = $1 AND j.opportunity_id = $2 AND h.id = 'sales-outcome-fixture'",
    [companyId, accepted.id],
  );
  assert.deepEqual(afterReopening.rows, [
    { calendar: null, status: 'cancelled' },
  ]);
  const {
    fixturePlans,
    prepareFixtures,
  } = require('./prepare-google-cancellation-fixtures.cjs');
  const target = (await submit({ ...body, variant: 'customer' }).expect(201))
    .body;
  const control = (await submit({ ...body, variant: 'customer' }).expect(201))
    .body;
  const settings = {
    companyId,
    jobId: target.id,
    controlJobId: control.id,
    calendarId: 'synthetic-fixture-id',
    start: '2099-12-01T12:00:00.000Z',
  };
  const plans = fixturePlans(settings);
  const bookings = new Map();
  let marked = false;
  let failSecond = true;
  const calendar = {
    calendars: {
      get: async () => ({
        data: {
          id: settings.calendarId,
          description: marked
            ? 'EcoGrand synthetic cancellation rehearsal'
            : 'Ordinary calendar',
        },
      }),
    },
    events: {
      get: async ({ eventId }) => {
        const data = bookings.get(eventId);
        if (!data) throw { response: { status: 404 } };
        return { data };
      },
      insert: async ({ calendarId, sendUpdates, requestBody }) => {
        assert.equal(calendarId, settings.calendarId);
        assert.equal(sendUpdates, 'none');
        assert.equal(requestBody.attendees, undefined);
        if (failSecond && requestBody.id === plans[1].booking.eventId)
          throw new Error('Provider fixture failure');
        assert.equal(bookings.has(requestBody.id), false);
        const data = {
          ...requestBody,
          etag: '"fixture-version"',
          status: 'confirmed',
        };
        bookings.set(data.id, data);
        return { data };
      },
    },
  };
  const api = async (method, path) => {
    assert.equal(method, 'GET');
    return (await read(path).expect(200)).body;
  };
  const prepare = (create) =>
    prepareFixtures(settings, { api, calendar, db: admin }, { create });
  const bookingRows = async () =>
    (
      await admin.query(
        'SELECT opportunity_id, calendar FROM crm_entries.jobs WHERE company_id = $1 AND opportunity_id = ANY($2)',
        [companyId, plans.map(({ id }) => id)],
      )
    ).rows;
  await assert.rejects(prepare(true), /synthetic rehearsal description/);
  assert.equal(bookings.size, 0);
  marked = true;
  assert.deepEqual(await prepare(false), { prepared: false });
  assert.equal(bookings.size, 0);
  await assert.rejects(prepare(true), /Provider fixture failure/);
  assert.equal(bookings.size, 1);
  assert.ok((await bookingRows()).every(({ calendar }) => calendar === null));
  failSecond = false;
  await admin.query(
    `CREATE FUNCTION crm_entries.reject_second_fixture_link() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN
      IF NEW.calendar->>'start' = '2099-12-01T14:00:00.000Z' THEN RAISE EXCEPTION 'Fixture link failed'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER reject_second_fixture_link BEFORE UPDATE OF calendar ON crm_entries.jobs
    FOR EACH ROW EXECUTE FUNCTION crm_entries.reject_second_fixture_link();`,
  );
  try {
    await assert.rejects(prepare(true), /Fixture link failed/);
    assert.equal(bookings.size, 2);
    assert.ok((await bookingRows()).every(({ calendar }) => calendar === null));
  } finally {
    await admin.query(
      'DROP TRIGGER reject_second_fixture_link ON crm_entries.jobs',
    );
  }
  assert.deepEqual(await prepare(true), { prepared: true });
  assert.deepEqual(await prepare(true), { prepared: true });
  assert.equal(bookings.size, 2);
  const saved = new Map(
    (await bookingRows()).map(({ opportunity_id, calendar }) => [
      opportunity_id,
      calendar,
    ]),
  );
  for (const { id, booking } of plans) assert.deepEqual(saved.get(id), booking);
  const quote = {
    form: {
      jobType: 'Pruning',
      jobValue: '150.00',
      desiredBudget: '175.00',
      additionalDetails: 'Updated scope',
    },
    hedges: {
      'hedge-2': { state: 'trim', trim: { mode: 'preset', preset: 'normal' } },
    },
    followUpNote: 'Call before arrival',
  };
  const edit = (id, token = ownerToken, company = companyId) => {
    const call = request(app.getHttpServer()).put(
      `/entries/postgres/companies/${company}/${id}/details`,
    );
    return token ? call.auth(token, { type: 'bearer' }) : call;
  };
  await edit(target.id, null).send(quote).expect(401);
  await edit(target.id, unknownToken).send(quote).expect(403);
  await edit(other.id).send(quote).expect(404);
  await edit(target.id, ownerToken, otherCompanyId).send(quote).expect(403);
  await edit(target.id)
    .send({ ...quote, salesStatus: 'open' })
    .expect(400);
  await edit(target.id)
    .send({ ...quote, form: { ...quote.form, email: 'other@example.test' } })
    .expect(400);
  const targetBefore = (
    await read(`/entries/postgres/companies/${companyId}/${target.id}`).expect(
      200,
    )
  ).body;
  const edited = (await edit(target.id).send(quote).expect(200)).body;
  assert.equal(edited.form.jobType, 'Pruning');
  assert.equal(edited.form.jobValue, '150.00');
  assert.equal(edited.displayLabel, 'New Client - Pruning');
  assert.equal(edited.form.email, targetBefore.form.email);
  assert.equal(edited.clientNameSnapshot, targetBefore.clientNameSnapshot);
  assert.equal(edited.createdAt, targetBefore.createdAt);
  assert.equal(edited.acceptedAt, targetBefore.acceptedAt);
  assert.equal(edited.salesStatusChangedAt, targetBefore.salesStatusChangedAt);
  assert.equal(edited.salesStatus, targetBefore.salesStatus);
  assert.deepEqual(edited.calendar, targetBefore.calendar);
  assert.deepEqual(edited.hedges, quote.hedges);
  await read(`/entries/postgres/companies/${companyId}/${target.id}`).expect(
    200,
    edited,
  );
  await edit(target.id)
    .send({ form: quote.form, hedges: quote.hedges })
    .expect(200, edited);
  const clearedNote = (
    await edit(target.id)
      .send({ ...quote, followUpNote: '' })
      .expect(200)
  ).body;
  assert.equal(clearedNote.followUpNote, undefined);

  const editedLead = (await edit(lead.id).send(quote).expect(200)).body;
  assert.equal(editedLead.salesStatus, 'not-proceeding');
  await submit(body, key).expect(201, lead);
  await read(`/entries/postgres/companies/${companyId}/${lead.id}`).expect(
    200,
    editedLead,
  );
  const clientAfterEdit = (
    await read(
      `/clients/postgres/companies/${companyId}/${lead.clientId}`,
    ).expect(200)
  ).body;
  assert.equal(clientAfterEdit.email, lead.form.email);
  assert.ok(
    clientAfterEdit.history.some(
      ({ entryId, jobValue }) => entryId === lead.id && jobValue === '150.00',
    ),
  );

  await admin.query(
    'UPDATE crm_entries.jobs SET execution = \'{"status":"running"}\'::jsonb WHERE company_id = $1 AND opportunity_id = $2',
    [companyId, target.id],
  );
  await edit(target.id).send(quote).expect(409);

  const contactPath = (company, client) =>
    `/clients/postgres/companies/${company}/${client}`;
  const patchContact = (client, token = ownerToken, company = companyId) => {
    const call = request(app.getHttpServer()).patch(
      `${contactPath(company, client)}/contact`,
    );
    return token ? call.auth(token, { type: 'bearer' }) : call;
  };
  const updatedEmail = 'updated-contact@example.test';
  const contactPatch = {
    email: ` ${updatedEmail} `,
    firstName: 'Renamed',
    address: '42 Contact Street',
  };
  await patchContact(lead.clientId, null).send(contactPatch).expect(401);
  await patchContact(lead.clientId, unknownToken)
    .send(contactPatch)
    .expect(403);
  await patchContact('f'.repeat(64)).send(contactPatch).expect(404);
  await patchContact('bad-client-id').send(contactPatch).expect(400);
  await patchContact(lead.clientId).send({}).expect(400);
  await patchContact(lead.clientId)
    .send({ clientId: other.clientId })
    .expect(400);
  await patchContact(lead.clientId).send({ email: 'bad email' }).expect(400);
  await patchContact(lead.clientId)
    .send({ phone: '', address: '', email: '' })
    .expect(400);
  await patchContact(lead.clientId)
    .send({ email: importedClient.contact.email.toUpperCase() })
    .expect(409);
  await admin.query(
    "UPDATE crm_access.memberships SET role = 'employee' WHERE company_id = $1 AND user_id = $2",
    [otherCompanyId, ownerId],
  );
  await patchContact(other.clientId, ownerToken, otherCompanyId)
    .send(contactPatch)
    .expect(403);
  await restoreOwner(otherCompanyId);

  const original = (
    await read(contactPath(companyId, lead.clientId)).expect(200)
  ).body;
  const updated = (
    await patchContact(lead.clientId).send(contactPatch).expect(200)
  ).body;
  assert.deepEqual(updated, {
    clientId: lead.clientId,
    firstName: 'Renamed',
    lastName: original.lastName,
    address: '42 Contact Street',
    phone: original.phone,
    email: updatedEmail,
  });
  await patchContact(lead.clientId).send(contactPatch).expect(200, updated);
  const editedContact = (
    await read(contactPath(companyId, lead.clientId)).expect(200)
  ).body;
  assert.equal(editedContact.email, updatedEmail);
  const matchEmail = (email) =>
    request(app.getHttpServer())
      .post(`/clients/postgres/companies/${companyId}/match`)
      .auth(ownerToken, { type: 'bearer' })
      .send({ email });
  await matchEmail(original.email).expect(200, { match: null });
  const editedMatch = (await matchEmail(updatedEmail).expect(200)).body.match;
  assert.equal(editedMatch.client.clientId, lead.clientId);
  assert.equal(editedMatch.matchedBy, 'email');
  const searchCurrent = (q) =>
    read(`/clients/postgres/companies/${companyId}`).query({ q });
  assert.deepEqual(
    (await searchCurrent(original.email).expect(200)).body.records,
    [],
  );
  const updatedSearch = (await searchCurrent(updatedEmail).expect(200)).body;
  assert.deepEqual(
    updatedSearch.records.map(({ clientId }) => clientId),
    [lead.clientId],
  );
  assert.deepEqual(editedContact.history, original.history);
  assert.equal(editedContact.jobsCount, original.jobsCount);
  const otherContact = (
    await read(contactPath(otherCompanyId, other.clientId)).expect(200)
  ).body;
  assert.equal(otherContact.email, original.email);
  await submit(body, key).expect(201, lead);
  const matched = (
    await submit({ ...body, form: { ...body.form, ...contactPatch } }).expect(
      201,
    )
  ).body;
  assert.equal(matched.clientId, lead.clientId);
  const reassignedAddress = (await submit(body).expect(201)).body;
  assert.notEqual(reassignedAddress.clientId, lead.clientId);
  const oldContactSearch = (await searchCurrent(original.email).expect(200))
    .body;
  assert.deepEqual(
    oldContactSearch.records.map(({ clientId }) => clientId),
    [reassignedAddress.clientId],
  );
  const reused = (await submit(body).expect(201)).body;
  assert.equal(reused.clientId, reassignedAddress.clientId);
  const legacy = await admin.query(
    'SELECT legacy_key FROM crm_entries.clients WHERE company_id = $1 AND id = $2',
    [companyId, lead.clientId],
  );
  assert.equal(legacy.rows[0].legacy_key, original.email);
  await patchContact(lead.clientId).send({ email: '' }).expect(200);
  const cleared = (
    await read(contactPath(companyId, lead.clientId)).expect(200)
  ).body;
  assert.equal(cleared.email, undefined);

  const localJob = (await submit({ ...body, variant: 'customer' }).expect(201))
    .body;
  const localPath = `/entries/postgres/companies/${companyId}/${localJob.id}`;
  const book = (id = localJob.id, token = ownerToken, company = companyId) => {
    const call = request(app.getHttpServer()).put(
      `/entries/postgres/companies/${company}/${id}/calendar`,
    );
    return token ? call.auth(token, { type: 'bearer' }) : call;
  };
  const localWindow = {
    start: '2099-09-01T13:00:00.000Z',
    end: '2099-09-01T14:00:00.000Z',
  };
  const initial = (await read(localPath).expect(200)).body;
  const readBooking = () => read(`${localPath}/calendar`);
  const initialBooking = (await readBooking().expect(200)).body;
  assert.equal(initialBooking.calendar, null);
  const bookingRequest = {
    ...localWindow,
    expectedRevision: initialBooking.revision,
  };
  await book(localJob.id, null).send(bookingRequest).expect(401);
  await book(localJob.id, unknownToken).send(bookingRequest).expect(403);
  await book(other.id).send(bookingRequest).expect(404);
  await book(localJob.id, ownerToken, otherCompanyId)
    .send(bookingRequest)
    .expect(404);
  await book(lead.id).send(bookingRequest).expect(409);
  await book().send(localWindow).expect(400);
  await book()
    .send({ ...bookingRequest, eventId: 'foreign' })
    .expect(400);
  await book()
    .send({
      expectedRevision: initialBooking.revision,
      start: '2020-01-01T13:00:00Z',
      end: '2020-01-01T14:00:00Z',
    })
    .expect(409);
  await read(localPath).expect(200, initial);
  await readBooking().expect(200, initialBooking);

  const booked = await Promise.all([
    book().send(bookingRequest).expect(200),
    book()
      .send({ ...bookingRequest, start: '2099-09-01T13:00:00Z' })
      .expect(200),
  ]);
  assert.deepEqual(booked[0].body, { ...initial, calendar: localWindow });
  assert.deepEqual(booked[1].body, booked[0].body);
  await book()
    .send({ ...bookingRequest, end: '2099-09-01T15:00:00Z' })
    .expect(409);
  await read(localPath).expect(200, booked[0].body);

  const move = (
    expectedRevision,
    window,
    token = ownerToken,
    company = companyId,
  ) => {
    const call = request(app.getHttpServer())
      .patch(`/entries/postgres/companies/${company}/${localJob.id}/calendar`)
      .send({ ...window, expectedRevision });
    return token ? call.auth(token, { type: 'bearer' }) : call;
  };
  const currentBooking = (await readBooking().expect(200)).body;
  assert.deepEqual(currentBooking.calendar, localWindow);
  assert.equal(
    BigInt(currentBooking.revision),
    BigInt(initialBooking.revision) + 1n,
  );
  await book()
    .send({ ...localWindow, expectedRevision: currentBooking.revision })
    .expect(409);
  const movedWindow = { ...localWindow, end: '2099-09-01T15:00:00.000Z' };
  await move(currentBooking.revision, movedWindow, null).expect(401);
  await move(currentBooking.revision, movedWindow, unknownToken).expect(403);
  await move(
    currentBooking.revision,
    movedWindow,
    ownerToken,
    otherCompanyId,
  ).expect(404);
  await move(currentBooking.revision, localWindow).expect(200, currentBooking);
  const [firstMove, retriedMove] = await Promise.all([
    move(currentBooking.revision, movedWindow).expect(200),
    move(currentBooking.revision, movedWindow).expect(200),
  ]);
  const moved = firstMove.body;
  assert.deepEqual(retriedMove.body, moved);
  assert.deepEqual(moved.calendar, movedWindow);
  assert.equal(BigInt(moved.revision), BigInt(currentBooking.revision) + 1n);
  await move(currentBooking.revision, movedWindow).expect(200, moved);
  await move(currentBooking.revision, localWindow).expect(409);
  await read(localPath).expect(200, { ...initial, calendar: movedWindow });

  await admin.query(
    'UPDATE crm_entries.jobs SET calendar = $3 WHERE company_id = $1 AND opportunity_id = $2',
    [companyId, localJob.id, { ...movedWindow, timeZone: 'America/Toronto' }],
  );
  const importedStyle = (await readBooking().expect(200)).body;
  await move(moved.revision, localWindow).expect(409);
  const returned = (await move(importedStyle.revision, localWindow).expect(200))
    .body;
  assert.deepEqual(returned.calendar, {
    ...localWindow,
    timeZone: 'America/Toronto',
  });
  await move(currentBooking.revision, localWindow).expect(409);
  const cancelLocal = (revision) =>
    cancel(localJob.id, ownerToken, companyId, revision);
  await cancelLocal(currentBooking.revision).expect(409);
  await readBooking().expect(200, returned);
  await cancelLocal(returned.revision).expect(200, initial);
  await cancelLocal(returned.revision).expect(200, initial);
  const removed = (await readBooking().expect(200)).body;
  assert.equal(removed.calendar, null);
  assert.equal(BigInt(removed.revision), BigInt(returned.revision) + 1n);
  await move(returned.revision, movedWindow).expect(409);
  await book().send(bookingRequest).expect(409);
  await readBooking().expect(200, removed);
  const freshBookingRequest = {
    ...localWindow,
    expectedRevision: removed.revision,
  };
  const competingBookings = await Promise.all([
    book().send(freshBookingRequest),
    book().send({ ...movedWindow, expectedRevision: removed.revision }),
  ]);
  assert.deepEqual(
    competingBookings.map(({ status }) => status).sort(),
    [200, 409],
  );
  const rebooked = (await readBooking().expect(200)).body;
  assert.deepEqual(
    rebooked.calendar,
    competingBookings.find(({ status }) => status === 200).body.calendar,
  );
  assert.equal(BigInt(rebooked.revision), BigInt(removed.revision) + 1n);
  await book().send(bookingRequest).expect(409);
  await move(returned.revision, movedWindow).expect(409);
  await cancelLocal(returned.revision).expect(409);
  await readBooking().expect(200, rebooked);
  const [competingCancel, competingMove] = await Promise.all([
    cancelLocal(rebooked.revision),
    move(
      rebooked.revision,
      rebooked.calendar.end === movedWindow.end ? localWindow : movedWindow,
    ),
  ]);
  assert.deepEqual(
    [competingCancel.status, competingMove.status].sort(),
    [200, 409],
  );
  if (competingMove.status === 200) {
    await readBooking().expect(200, competingMove.body);
    await cancelLocal(competingMove.body.revision).expect(200, initial);
  } else {
    await read(localPath).expect(200, initial);
  }

  const runtimeBooking = await pool.connect();
  try {
    await runtimeBooking.query('BEGIN');
    await runtimeBooking.query('SET LOCAL ROLE ecogrand_runtime');
    await runtimeBooking.query(
      `SELECT set_config('crm.company_id', $1, true),
              set_config('crm.identity_issuer', $2, true),
              set_config('crm.identity_subject', $3, true)`,
      [companyId, scope.issuer, scope.subject],
    );
    await assert.rejects(
      runtimeBooking.query(
        'UPDATE crm_entries.jobs SET calendar = $3 WHERE company_id = $1 AND opportunity_id = $2',
        [companyId, localJob.id, { ...localWindow, eventId: 'unverified' }],
      ),
      { code: '23514' },
    );
  } finally {
    await runtimeBooking.query('ROLLBACK');
    runtimeBooking.release();
  }

  const setLocalState = (calendar, execution = null) =>
    admin.query(
      'UPDATE crm_entries.jobs SET calendar = $3, execution = $4 WHERE company_id = $1 AND opportunity_id = $2',
      [companyId, localJob.id, calendar, execution],
    );
  await setLocalState({ ...localWindow, eventId: 'provider-fixture' });
  const providerRevision = (await readBooking().expect(200)).body.revision;
  await move(providerRevision, movedWindow).expect(409);
  await book()
    .send({ ...localWindow, expectedRevision: providerRevision })
    .expect(409);
  await read(localPath).expect(200, {
    ...initial,
    calendar: { ...localWindow, eventId: 'provider-fixture' },
  });
  for (const status of ['running', 'completed']) {
    await setLocalState(null, { status });
    const { revision } = (await readBooking().expect(200)).body;
    await book()
      .send({ ...localWindow, expectedRevision: revision })
      .expect(409);
  }
  await setLocalState(null);
  await admin.query(
    `INSERT INTO crm_crew.history (company_id, id, employee_id, job_id, hours_worked, status, legacy_record)
     SELECT company_id, 'local-booking-crew-fixture', id, $2, 0, 'scheduled', '{}'::jsonb
     FROM crm_crew.roster WHERE company_id = $1 ORDER BY id LIMIT 1`,
    [companyId, localJob.id],
  );
  const { revision } = (await readBooking().expect(200)).body;
  await book()
    .send({ ...localWindow, expectedRevision: revision })
    .expect(409);
  await read(localPath).expect(200, initial);
  await setLocalState(localWindow);
  const crewBooking = (await readBooking().expect(200)).body;
  await move(crewBooking.revision, movedWindow).expect(409);
  await readBooking().expect(200, crewBooking);

  await verifyLocalCalendar({
    app,
    admin,
    companyId,
    otherCompanyId,
    ownerId,
    ownerToken,
    unknownToken,
    calendarRequests,
    createJob: async (company) =>
      (
        await post(ownerToken, company, randomUUID())
          .send({ ...body, variant: 'customer' })
          .expect(201)
      ).body.id,
  });
  // These guard-only rows have no employee history payload for the browser.
  await admin.query(
    "DELETE FROM crm_crew.history WHERE company_id = $1 AND id IN ('sales-outcome-fixture', 'local-booking-crew-fixture')",
    [companyId],
  );
}

module.exports = { verifyOpportunityCreation };

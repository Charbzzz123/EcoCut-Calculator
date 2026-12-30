const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { expect } = require('@playwright/test');

async function verifyRepeatClientWork({
  page,
  call,
  admin,
  origin,
  ownerToken,
  company,
  otherCompany,
}) {
  const api = (area, id = company) => '/' + area + '/postgres/companies/' + id;
  const send = (verb, path) => call(verb, path, ownerToken);
  const create = (variant, form) =>
    send('post', api('entries'))
      .set('Idempotency-Key', randomUUID())
      .send({ variant, form, hedges: {} });
  const customer = {
    firstName: 'Élodie',
    lastName: 'Côte-Reprise',
    phone: '4385550192',
    address: '44 Synthetic Repeat Road',
    jobType: 'Original hedge trim',
    jobValue: '310',
  };
  const neighbor = {
    ...customer,
    firstName: 'Noémie',
    address: '46 Synthetic Repeat Road',
    jobType: 'Lawn visit',
  };
  const target = (await create('customer', customer).expect(201)).body;
  const distinct = (await create('warm-lead', neighbor).expect(201)).body;
  assert.notEqual(target.clientId, distinct.clientId);
  await create('warm-lead', { ...customer, firstName: 'Different' }).expect(
    409,
  );
  const contractId = randomUUID();
  await send('post', api('finance') + '/contracts')
    .send({
      id: contractId,
      jobId: target.id,
      agreedCents: 31000,
      acceptedOn: '2026-01-01',
    })
    .expect(201);
  const accountId = randomUUID();
  await send('post', api('finance') + '/accounts')
    .send({
      id: accountId,
      name: 'Repeat test drawer',
      kind: 'cash',
      openingCents: 0,
      openingOn: '2026-01-01',
    })
    .expect(201);
  const oldContractPath = api('finance') + '/contracts/' + contractId;
  await send('post', oldContractPath + '/changes')
    .send({
      id: randomUUID(),
      kind: 'payment',
      cents: 7500,
      accountId,
      effectiveOn: '2026-01-02',
      note: 'Original trim deposit',
    })
    .expect(201);
  const oldContract = (await send('get', oldContractPath).expect(200)).body;
  const dashboard = () =>
    send('get', api('dashboard'))
      .expect(200)
      .then(({ body }) => body);
  const baseline = await dashboard();
  const exactMatches = () =>
    send('get', api('clients') + '?q=' + customer.phone)
      .expect(200)
      .then(({ body }) => body.records);
  const directory = origin + '/hub/workspace/' + company + '/clients';
  const search = page.getByLabel('Search clients', { exact: true });
  const service = page.getByLabel('Service or job type', { exact: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const records = page
    .getByRole('list', { name: 'Workspace records' })
    .getByRole('listitem');
  const history = page.getByRole('region', { name: 'Client history' });
  const selected = (name) =>
    records
      .filter({ hasText: name })
      .getByRole('button', { name: 'View history' });
  const repeatSite = '98 Synthetic Return Road';
  const repeatType = 'Seasonal conifer pruning';
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(directory);
  await search.fill(customer.phone);
  await button('Apply filters').press('Enter');
  await expect(
    page.getByText('2 matching clients', { exact: true }),
  ).toBeVisible();
  await expect(records).toHaveCount(2);
  await selected('Noémie Côte-Reprise').press('Enter');
  await expect(history).toContainText(neighbor.address);
  await expect(history).not.toContainText(customer.address);
  await button('Close history').press('Enter');
  await selected('Élodie Côte-Reprise').press('Enter');
  await expect(history).toContainText(customer.address);
  await expect(history).not.toContainText(neighbor.address);
  await history
    .getByText('Add opportunity for this client', { exact: true })
    .press('Enter');
  const address = history.getByLabel('Job site', { exact: true });
  await expect(address).toHaveValue(customer.address);
  await address.fill(repeatSite);
  await history.getByLabel('Job type', { exact: true }).fill(repeatType);
  await history.getByLabel('Job value (CAD)', { exact: true }).fill('175');
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    320,
  );

  let sent;
  let saved;
  const saveUrl = origin + '/api' + api('entries');
  await page.route(
    saveUrl,
    async (route) => {
      const req = route.request();
      sent = {
        body: req.postDataJSON(),
        key: req.headers()['idempotency-key'],
      };
      const committed = await route.fetch({
        headers: { ...req.headers(), authorization: 'Bearer ' + ownerToken },
      });
      assert.equal(committed.status(), 201);
      saved = await committed.json();
      await route.abort('failed');
    },
    { times: 1 },
  );
  await button('Save opportunity').press('Enter');
  await expect(page.getByRole('region', { name: 'Lead save' })).toContainText(
    'Lead could not be confirmed',
  );
  assert.equal(sent.body.clientId, target.clientId);
  assert.equal(sent.body.form.firstName, customer.firstName);
  const retry = page.waitForRequest(
    (req) => req.url() === saveUrl && req.method() === 'POST',
  );
  await button('Retry original lead').press('Enter');
  const request = await retry;
  assert.deepEqual(request.postDataJSON(), sent.body);
  assert.equal(request.headers()['idempotency-key'], sent.key);
  await expect(page).toHaveURL(
    origin + '/hub/workspace/' + company + '/jobs?job=' + saved.id,
  );
  await expect(
    page.getByRole('heading', { name: 'Lead saved', exact: true }),
  ).toBeVisible();
  await expect(records).toContainText(repeatSite);

  await page.goBack();
  await expect(search).toHaveValue(customer.phone);
  await expect(records).toHaveCount(2);
  await selected('Élodie Côte-Reprise').press('Enter');
  const jobs = history.getByRole('listitem');
  await expect(jobs).toHaveCount(2);
  const old = jobs.filter({ hasText: customer.address });
  const repeat = jobs.filter({ hasText: repeatSite });
  await expect(old).toContainText('accepted');
  await expect(repeat).toContainText('open');
  await expect(
    repeat.getByRole('link', { name: 'Contract and payments' }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 844 });
  await old.getByRole('link', { name: 'Contract and payments' }).press('Enter');
  await expect(
    page.getByRole('region', { name: 'Contract details' }),
  ).toContainText('Original trim deposit');
  await expect(
    page.getByRole('region', { name: 'Contract details' }),
  ).toContainText('235.00');
  await page.goBack();
  await service.fill(repeatType);
  await button('Apply filters').press('Enter');
  await expect(records).toHaveCount(1);
  await expect(records).toContainText('Élodie Côte-Reprise');
  await page.reload();
  await expect(service).toHaveValue(repeatType);
  await expect(records).toHaveCount(1);

  const matches = await exactMatches();
  assert.equal(matches.length, 2);
  const repeatClient = matches.find(
    (entry) => entry.clientId === target.clientId,
  );
  assert.equal(repeatClient.jobsCount, 2);
  assert.equal(repeatClient.openOpportunityCount, 1);
  assert.equal(repeatClient.acceptedOpportunityCount, 1);
  assert.equal(repeatClient.address, customer.address);
  assert.equal(
    matches.find((entry) => entry.clientId === distinct.clientId).jobsCount,
    1,
  );
  const after = await dashboard();
  assert.equal(after.open, baseline.open + 1);
  assert.equal(after.schedule, baseline.schedule);
  await send('get', api('finance') + '/job?id=' + saved.id).expect(404);
  assert.deepEqual(
    (await send('get', oldContractPath).expect(200)).body,
    oldContract,
  );
  const { rows } = await admin.query(
    'SELECT company_id, client_id FROM crm_entries.opportunities WHERE id=$1',
    [saved.id],
  );
  assert.deepEqual(rows, [{ company_id: company, client_id: target.clientId }]);
  const { body: other } = await send(
    'get',
    api('clients', otherCompany) + '?q=' + customer.phone,
  ).expect(200);
  assert.equal(other.total, 0);
  console.log(
    'Repeat work kept the selected client and left the original payment with its job.',
  );
}

module.exports = { verifyRepeatClientWork };

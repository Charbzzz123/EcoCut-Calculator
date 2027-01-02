const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { expect } = require('@playwright/test');

async function verifyAmbiguousClientWork({
  page,
  call,
  origin,
  ownerToken,
  company,
  otherCompany,
}) {
  const api = (area, scope = company) =>
    '/' + area + '/postgres/companies/' + scope;
  const send = (verb, path) => call(verb, path, ownerToken);
  const workspace = origin + '/hub/workspace/' + company;
  const create = async (form, variant = 'customer') =>
    (
      await send('post', api('entries'))
        .set('Idempotency-Key', randomUUID())
        .send({ variant, form, hedges: {} })
        .expect(201)
    ).body;
  const sameName = {
    firstName: 'Anaïs',
    lastName: 'Rivière-Choix',
    address: '63 Synthetic Match Road',
    jobType: 'Hedge care',
    jobValue: '240',
  };
  const first = {
    ...sameName,
    email: 'anais-north@example.test',
    phone: '4385550193',
  };
  const second = {
    ...sameName,
    email: 'anais-south@example.test',
    phone: '4385550194',
    jobType: 'Fence trim',
  };
  const source = {
    ...sameName,
    firstName: 'Émile',
    address: '71 Synthetic Referral Road',
    email: 'emile@example.test',
    phone: '4385550195',
    jobType: 'Cedars',
  };
  const a = await create(first);
  const b = await create(second);
  const c = await create(source);
  assert.notEqual(a.clientId, b.clientId);
  const ids = [a.clientId, b.clientId, c.clientId];
  const client = async (id) =>
    (await send('get', api('clients') + '/' + id).expect(200)).body;
  const relationships = async (id) =>
    (await send('get', api('relationships') + '/' + id).expect(200)).body;
  const jobHistory = async () =>
    Promise.all(ids.map(async (id) => (await client(id)).history));
  const before = await jobHistory();
  const directory = await send(
    'get',
    api('clients') + '?q=Rivière-Choix',
  ).expect(200);
  assert.equal(directory.body.total, 3);
  const { body: match } = await send('post', api('clients') + '/match')
    .send({
      firstName: first.firstName,
      lastName: first.lastName,
      address: first.address,
      email: first.email,
    })
    .expect(409);
  assert.equal(match.code, 'ambiguous-client-match');

  const button = (name, root = page) =>
    root.getByRole('button', { name, exact: true });
  const link = (name, root = page) =>
    root.getByRole('link', { name, exact: true });
  const rows = page
    .getByRole('list', { name: 'Workspace records' })
    .getByRole('listitem');
  const history = page.getByRole('region', { name: 'Client history' });
  const field = (name, root = page) => root.getByLabel(name, { exact: true });
  async function findClients(query) {
    await field('Search clients').fill(query);
    await button('Apply filters').press('Enter');
    await expect(page).toHaveURL((url) => url.searchParams.get('q') === query);
  }
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(workspace + '/jobs');
  await page.getByText('Add warm lead', { exact: true }).press('Enter');
  for (const [label, value] of Object.entries({
    'First name': first.firstName,
    'Last name': first.lastName,
    Address: first.address,
    Email: first.email,
    'Job type': 'Leaf clearing',
    'Job value': '130',
  }))
    await field(label).fill(value);
  await button('Save lead').press('Enter');
  const rejection = page.getByRole('region', { name: 'Lead save' });
  await expect(rejection.getByRole('alert')).toContainText(
    'Multiple clients match',
  );
  assert.deepEqual(await jobHistory(), before);
  assert.equal(
    (await send('get', api('clients') + '?q=Rivière-Choix').expect(200)).body
      .total,
    3,
  );

  await link('Find client in Client Book', rejection).press('Enter');
  await findClients('Anaïs Rivière-Choix');
  await expect(rows).toHaveCount(2);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    320,
  );
  await button('View history', rows.filter({ hasText: second.email })).press(
    'Enter',
  );
  await expect(history).toContainText(second.email);
  await history
    .getByText('Add opportunity for this client', { exact: true })
    .press('Enter');
  await field('Job type', history).fill('Leaf clearing');
  await field('Job value (CAD)', history).fill('130');
  const saved = page.waitForResponse(
    (reply) =>
      reply.request().method() === 'POST' &&
      new URL(reply.url()).pathname === '/api' + api('entries'),
  );
  await button('Save opportunity', history).click();
  const reply = await saved;
  assert.equal(reply.status(), 201, await reply.text());
  assert.equal(reply.request().postDataJSON().clientId, b.clientId);
  await expect(
    page.getByRole('heading', { name: 'Lead saved', exact: true }),
  ).toBeVisible();
  const withRepeat = await jobHistory();
  assert.deepEqual(withRepeat[0], before[0]);
  assert.deepEqual(withRepeat[2], before[2]);
  assert.equal(withRepeat[1].length, 2);
  assert.ok(withRepeat[1].some((job) => job.entryId === b.id));
  const repeat = withRepeat[1].find((job) => job.entryId !== b.id);
  assert.equal(repeat.salesStatus, 'open');

  for (const id of [a.clientId, b.clientId]) {
    const { revision } = await relationships(id);
    await send('post', api('relationships') + '/' + id)
      .send({ kind: 'create-household', revision, requestId: randomUUID() })
      .expect(200);
  }
  await page.goto(workspace + '/clients');
  await findClients(source.email);
  await button('View history', rows.filter({ hasText: source.email })).press(
    'Enter',
  );
  await link('Customer relationships', history).press('Enter');
  const relationshipUrl = workspace + '/relationships/' + c.clientId;
  await expect(page).toHaveURL(relationshipUrl);
  const confirm = page.getByRole('dialog', {
    name: 'Change customer relationship?',
  });
  async function correct(action, target, note) {
    await button(action).press('Enter');
    await field('Client name or contact').fill('Anaïs Rivière-Choix');
    const matchingClients = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api' + api('clients') &&
        url.searchParams.get('q') === 'Anaïs Rivière-Choix'
      );
    });
    await button('Search').click();
    assert.equal((await matchingClients).status(), 200);
    const choices = page
      .getByRole('listitem')
      .filter({ hasText: 'Anaïs Rivière-Choix' })
      .filter({ has: button('Select') });
    await expect(choices).toHaveCount(2);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      page.viewportSize().width,
    );
    await field('Change note (optional)').fill(note);
    await button('Select', choices.filter({ hasText: target.email })).press(
      'Enter',
    );
    await expect(confirm).toContainText(target.email);
    await expect(confirm).toContainText('Émile Rivière-Choix');
    await button('Save change', confirm).press('Enter');
    await expect(confirm).toHaveCount(0);
    await expect(page.getByText(note, { exact: true })).toBeVisible();
  }
  await correct('Set or correct referrer', first, 'Initial referral choice');
  await correct(
    'Join another client’s household',
    first,
    'Initial household choice',
  );
  await page.setViewportSize({ width: 1440, height: 844 });
  await correct('Set or correct referrer', second, 'Corrected referral choice');
  await correct(
    'Join another client’s household',
    second,
    'Corrected household choice',
  );
  await page.reload();
  await expect(
    page.getByText('Corrected referral choice', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Corrected household choice', { exact: true }),
  ).toBeVisible();
  for (const name of ['Referrals', 'Household']) {
    const section = page.locator('section').filter({
      has: page.getByRole('heading', { name, exact: true }),
    });
    await expect(link('Anaïs Rivière-Choix', section)).toHaveAttribute(
      'href',
      '/hub/workspace/' + company + '/relationships/' + b.clientId,
    );
  }
  const [old, selected, corrected] = await Promise.all(ids.map(relationships));
  assert.equal(corrected.referrer.id, b.clientId);
  assert.deepEqual(
    corrected.members.map(({ id }) => id),
    [b.clientId],
  );
  assert.equal(old.referred.length, 0);
  assert.equal(old.members.length, 0);
  assert.deepEqual(
    selected.referred.map(({ id }) => id),
    [c.clientId],
  );
  assert.deepEqual(
    selected.members.map(({ id }) => id),
    [c.clientId],
  );
  const referral = corrected.history.find(
    (event) => event.note === 'Corrected referral choice',
  );
  assert.equal(referral.previous.referrerId, a.clientId);
  assert.equal(referral.next.referrerId, b.clientId);
  const household = corrected.history.find(
    (event) => event.note === 'Corrected household choice',
  );
  assert.equal(household.previous.householdId, old.householdId);
  assert.equal(household.next.householdId, selected.householdId);
  assert.deepEqual(await jobHistory(), withRepeat);
  await link('Back to Client Book').press('Enter');
  await findClients(source.email);
  await button('View history', rows.filter({ hasText: source.email })).press(
    'Enter',
  );
  await expect(history.getByRole('listitem')).toHaveCount(1);
  await expect(history.getByRole('link', { name: 'Open job' })).toHaveAttribute(
    'href',
    '/hub/workspace/' + company + '/jobs?job=' + c.id,
  );
  assert.equal(
    (
      await send(
        'get',
        api('clients', otherCompany) + '?q=Rivière-Choix',
      ).expect(200)
    ).body.total,
    0,
  );
  console.log(
    'Ambiguous matches require explicit selection. Relationship corrections preserved all three job histories.',
  );
}

module.exports = { verifyAmbiguousClientWork };

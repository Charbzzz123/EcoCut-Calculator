const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { expect } = require('@playwright/test');

async function verifyCompanyRecords({
  page,
  call,
  admin,
  origin,
  ownerId,
  ownerToken,
  membership,
  first,
  second,
}) {
  const firstName = 'Synthetic';
  const lastName = 'Parallelname';
  const name = firstName + ' ' + lastName;
  const api = (area, company) => '/' + area + '/postgres/companies/' + company;
  const workspace = (company) => origin + '/hub/workspace/' + company;
  const dashboard = (company, status = 200) =>
    call('get', api('dashboard', company), ownerToken).expect(status);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const link = (name) => page.getByRole('link', { name, exact: true });
  const alert = page.getByRole('alert');
  const fixtures = [];

  for (const [index, company] of [first, second].entries()) {
    const address = index + 31 + ' Synthetic Isolation Road';
    const email = (index ? 'south' : 'north') + '-isolation@example.test';
    const amounts = [24600, 38700];
    const before = (await dashboard(company)).body;
    const { body: entry } = await call(
      'post',
      api('entries', company),
      ownerToken,
    )
      .set('Idempotency-Key', randomUUID())
      .send({
        variant: 'customer',
        form: {
          firstName,
          lastName,
          address,
          email,
          phone: index ? '5145550181' : '5145550182',
          jobType: 'Synthetic isolation trim',
          jobValue: (amounts[index] / 100).toFixed(2),
        },
        hedges: {},
      })
      .expect(201);
    const { body: directory } = await call(
      'get',
      api('clients', company) + '?q=' + lastName,
      ownerToken,
    ).expect(200);
    assert.equal(directory.total, 1);
    await call('post', api('finance', company) + '/contracts', ownerToken)
      .send({
        id: randomUUID(),
        jobId: entry.id,
        agreedCents: amounts[index],
        acceptedOn: '2026-01-01',
      })
      .expect(201);
    const { body: finance } = await call(
      'get',
      api('finance', company) + '/job?id=' + entry.id,
      ownerToken,
    ).expect(200);
    assert.ok(finance.contractId, 'The accepted job must link to its contract');
    fixtures.push({
      company,
      address,
      email,
      jobId: entry.id,
      contractId: finance.contractId,
      clientId: directory.records[0].clientId,
      amount: amounts[index],
      schedule: before.schedule + 1,
    });
  }
  assert.notEqual(fixtures[0].jobId, fixtures[1].jobId);
  assert.notEqual(fixtures[0].clientId, fixtures[1].clientId);
  assert.notEqual(fixtures[0].contractId, fixtures[1].contractId);

  // Another storage rehearsal grants this identity a third fixture membership.
  const { rows: suspended } = await admin.query(
    `UPDATE crm_access.memberships SET revoked_at=greatest(now(),granted_at)
     WHERE user_id=$1 AND company_id NOT IN ($2,$3) AND revoked_at IS NULL
     RETURNING company_id`,
    [ownerId, first, second],
  );
  try {
    for (const index of [0, 1]) {
      const own = fixtures[index];
      const other = fixtures[1 - index];
      const width = index ? 390 : 1440;
      await membership(own.company, false);
      await membership(other.company, true);
      const { body: access } = await call(
        'get',
        '/hub/companies',
        ownerToken,
      ).expect(200);
      assert.deepEqual(
        access.companies
          .filter((company) => company.role === 'owner')
          .map(({ id }) => id),
        [own.company],
      );
      await page.setViewportSize({ width, height: 844 });
      await page.goto(origin + '/hub');
      await expect(link('Open workspace')).toHaveCount(1);
      await link('Open workspace').press('Enter');
      const company = page.getByLabel('Company', { exact: true });
      await expect(company).toHaveValue(own.company);
      await expect(company.locator('option')).toHaveCount(1);
      const search = page.getByRole('textbox', { name: 'Search clients' });
      await search.fill(lastName);
      const filtered = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.pathname.endsWith('/clients/postgres/companies/' + own.company) &&
          url.searchParams.get('q') === lastName
        );
      });
      await button('Apply filters').click();
      assert.equal((await filtered).status(), 200);
      await expect(
        page.getByRole('status').filter({ hasText: '1 matching clients' }),
      ).toBeVisible();
      const entry = page.getByRole('listitem').filter({ hasText: name });
      await expect(entry).toHaveCount(1);
      await entry
        .getByRole('button', { name: 'View history', exact: true })
        .click();
      const history = page.getByRole('region', { name: 'Client history' });
      await expect(history).toContainText(own.address);
      await expect(history).toContainText(own.email);
      await expect(history).not.toContainText(other.address);
      await expect(history).not.toContainText(other.email);
      await history
        .getByRole('link', { name: 'Open job', exact: true })
        .press('Enter');
      await expect(page).toHaveURL(
        workspace(own.company) + '/jobs?job=' + own.jobId,
      );
      const job = page.getByRole('list', { name: 'Workspace records' });
      await expect(job).toContainText(own.address);
      await expect(job).not.toContainText(other.address);

      // A saved link to the other company is denied, even for a job with the same name.
      await page.goto(workspace(other.company) + '/jobs?job=' + other.jobId);
      await expect(alert).toHaveText(
        'You do not have access to this workspace.',
      );
      await expect(
        page.getByRole('navigation', { name: 'Workspace sections' }),
      ).toHaveCount(0);
      await page.goto(workspace(own.company) + '/jobs?job=' + other.jobId);
      await expect(alert).toContainText('This job is unavailable');
      await expect(alert).toBeFocused();
      await expect(
        job.getByRole('listitem').filter({ hasText: other.address }),
      ).toHaveCount(0);
      await page.getByRole('link', { name: /Back to all jobs/ }).press('Enter');
      await expect(page).toHaveURL(workspace(own.company) + '/jobs');

      await page.goto(workspace(own.company) + '/finance?job=' + own.jobId);
      const contract = page.getByRole('region', { name: 'Contract details' });
      await expect(contract).toContainText((own.amount / 100).toFixed(2));
      await expect(contract).not.toContainText((other.amount / 100).toFixed(2));
      await page.goto(workspace(other.company) + '/finance?job=' + other.jobId);
      await expect(alert).toHaveText(
        'You do not have access to this workspace.',
      );
      await expect(contract).toHaveCount(0);

      await page.goto(workspace(own.company) + '/home');
      await expect(
        page.getByRole('link', { name: /To schedule/ }).locator('strong'),
      ).toHaveText(String(own.schedule));
      await link('Returning customer report').press('Enter');
      await expect(
        page.getByRole('heading', { name: 'Returning customers', exact: true }),
      ).toBeVisible();
      await page.goto(workspace(other.company) + '/retention-report');
      await expect(alert).toHaveText(
        'You do not have access to this workspace.',
      );
      await expect(
        page.getByRole('heading', { name: 'Returning customers', exact: true }),
      ).toHaveCount(0);
      await expect(button('Run report')).toHaveCount(0);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
      );

      const clients = api('clients', own.company);
      const match = (company, email, status) =>
        call('post', api('clients', company) + '/match', ownerToken)
          .send({ email })
          .expect(status);
      assert.equal(
        (await match(own.company, own.email, 200)).body.match.client.clientId,
        own.clientId,
      );
      assert.equal(
        (await match(own.company, other.email, 200)).body.match,
        null,
      );
      await match(other.company, other.email, 403);
      await call('get', clients + '/' + other.clientId, ownerToken).expect(404);
      await call(
        'get',
        api('clients', other.company) + '/' + other.clientId + '/summary',
        ownerToken,
      ).expect(403);
      await call(
        'get',
        api('finance', own.company) + '/contracts/' + other.contractId,
        ownerToken,
      ).expect(404);
      await call(
        'get',
        api('finance', other.company) + '/contracts/' + other.contractId,
        ownerToken,
      ).expect(403);
      await dashboard(other.company, 403);
      await call(
        'get',
        api('storage', other.company) + '/reconciliation',
        ownerToken,
      ).expect(403);
      const follow = (company, jobId, status) =>
        call('post', api('follow-ups', company) + '/' + jobId, ownerToken)
          .send({
            requestId: randomUUID(),
            revision: 0,
            kind: 'create',
            action: 'Verify access',
            dueOn: '2027-01-15',
          })
          .expect(status);
      await follow(own.company, other.jobId, 404);
      await follow(other.company, other.jobId, 403);
      await follow(own.company, own.jobId, 200);
    }
    const { rows } = await admin.query(
      `SELECT company_id, opportunity_id FROM crm_entries.follow_up_events
       WHERE opportunity_id = ANY($1::text[]) ORDER BY company_id, opportunity_id`,
      [fixtures.map(({ jobId }) => jobId)],
    );
    assert.deepEqual(
      rows,
      fixtures
        .map(({ company, jobId }) => ({
          company_id: company,
          opportunity_id: jobId,
        }))
        .sort((a, b) => a.company_id.localeCompare(b.company_id)),
    );
  } finally {
    await membership(first, false);
    await membership(second, false);
    for (const { company_id } of suspended) await membership(company_id, false);
  }
  console.log(
    'Matched-name records stayed isolated in both directions in Chromium.',
  );
  return fixtures;
}

module.exports = { verifyCompanyRecords };

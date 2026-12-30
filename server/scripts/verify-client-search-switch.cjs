const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

async function verifyClientSearchSwitch({ page, origin, ownerToken, clients }) {
  const picker = page.getByLabel('Company', { exact: true });
  const search = page.getByRole('textbox', { name: 'Search clients' });
  const service = page.getByLabel('Service or job type', { exact: true });
  const relationship = page.getByLabel('Relationship', { exact: true });
  const schedule = page.getByRole('checkbox', { name: 'To schedule' });
  const apply = page.getByRole('button', {
    name: 'Apply filters',
    exact: true,
  });
  const records = page.getByRole('list', { name: 'Workspace records' });
  const api = (company) => '/api/clients/postgres/companies/' + company;
  const workspace = (company) =>
    origin + '/hub/workspace/' + company + '/clients';
  const searchQuery = (fixture) => ({
    q: fixture.email,
    relationship: 'customer',
    schedule: '1',
    service: 'Synthetic isolation trim',
  });
  const searchUrl = (fixture) => (url) => {
    const query = Object.entries(searchQuery(fixture));
    return (
      origin + url.pathname === workspace(fixture.company) &&
      url.searchParams.size === query.length &&
      query.every(([key, value]) => url.searchParams.get(key) === value)
    );
  };

  async function applySearch(fixture) {
    await search.fill(fixture.email);
    await relationship.selectOption('customer');
    await schedule.check();
    await service.fill('Synthetic isolation trim');
    await apply.press('Enter');
    await expect(page).toHaveURL(searchUrl(fixture));
  }

  async function checkSearch(fixture) {
    await expect(picker).toHaveValue(fixture.company);
    await expect(search).toHaveValue(fixture.email);
    await expect(relationship).toHaveValue('customer');
    await expect(schedule).toBeChecked();
    await expect(service).toHaveValue('Synthetic isolation trim');
    await expect(
      page.getByText('1 matching clients', { exact: true }),
    ).toBeVisible();
    const row = records.getByRole('listitem');
    await expect(row).toHaveCount(1);
    await row
      .getByRole('button', { name: 'View history', exact: true })
      .press('Enter');
    const history = page.getByRole('region', { name: 'Client history' });
    await expect(history).toContainText(fixture.address);
    await expect(history).toContainText(fixture.email);
    await history
      .getByRole('button', { name: 'Close history', exact: true })
      .press('Enter');
  }

  for (const [index, source] of clients.entries()) {
    const destination = clients[1 - index];
    const width = index ? 390 : 1440;
    const heldUrl = (url) =>
      url.pathname === api(source.company) &&
      url.searchParams.get('q') === source.email;
    const { promise: release, resolve: releaseResponse } =
      Promise.withResolvers();
    const requests = [];
    const collect = (request) => {
      const url = new URL(request.url());
      if (
        [api(source.company), api(destination.company)].includes(url.pathname)
      )
        requests.push(url);
    };
    let heldResponse;
    let settled = false;
    await page.setViewportSize({ width, height: 844 });
    page.on('request', collect);
    try {
      await page.goto(workspace(source.company));
      await expect(records).toBeVisible();
      await page.route(
        heldUrl,
        async (route) => {
          try {
            const reply = await route.fetch({
              headers: {
                ...route.request().headers(),
                authorization: 'Bearer ' + ownerToken,
              },
            });
            heldResponse = { status: reply.status(), data: await reply.json() };
            await release;
            await route.fulfill({ response: reply });
          } catch (error) {
            if (!heldResponse) throw error;
          } finally {
            settled = true;
          }
        },
        { times: 1 },
      );
      await applySearch(source);
      await expect.poll(() => heldResponse?.status).toBe(200);
      assert.equal(heldResponse.data.total, 1);
      assert.equal(heldResponse.data.records[0].clientId, source.clientId);
      await expect(
        page.getByText('Loading workspace…', { exact: true }),
      ).toBeVisible();
      await expect(records).toHaveCount(0);
      await picker.selectOption(destination.company);
      await expect(page).toHaveURL(workspace(destination.company));
      await expect(picker).toHaveValue(destination.company);
      await expect(search).toHaveValue('');
      await expect(service).toHaveValue('');
      await expect(relationship).toHaveValue('');
      await expect(schedule).not.toBeChecked();
      await expect(records).toBeVisible();
      const destinationRecords = await records.innerText();
      releaseResponse();
      await expect.poll(() => settled).toBe(true);
      await expect(picker).toHaveValue(destination.company);
      await expect(records).toHaveText(destinationRecords, { useInnerText: true });
      assert.deepEqual(
        requests
          .filter((url) => url.pathname === api(destination.company))
          .map((url) => url.search),
        [''],
      );

      await page.goBack();
      await expect(page).toHaveURL(searchUrl(source));
      await checkSearch(source);
      await page.reload();
      await checkSearch(source);
      await page.goForward();
      await expect(page).toHaveURL(workspace(destination.company));
      await expect(search).toHaveValue('');
      await applySearch(destination);
      await checkSearch(destination);
      const filtered = requests.filter((url) => url.searchParams.has('q'));
      assert.ok(filtered.filter(heldUrl).length >= 3);
      for (const url of filtered) {
        const fixture = clients.find(
          ({ company }) => url.pathname === api(company),
        );
        assert.deepEqual(
          Object.fromEntries(url.searchParams),
          searchQuery(fixture),
        );
      }
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
    } finally {
      releaseResponse();
      await page.unroute(heldUrl);
      page.off('request', collect);
    }
  }
  console.log(
    'Filtered Client Book searches kept their company through switch, Back and reload.',
  );
}

module.exports = { verifyClientSearchSwitch };

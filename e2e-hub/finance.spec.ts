import { expect, test } from '@playwright/test';

const company = '00000000-0000-4000-8000-000000000001';
test('owner records a contract and retries a payment without duplicating it', async ({ page }) => {
  let account: Record<string, unknown> | null = null;
  let contract: Record<string, unknown> | null = null;
  const paymentIds: string[] = [];
  const job = {
    jobId: 'job-1',
    label: 'Sample trim',
    acceptedAt: '2026-01-01T12:00:00Z',
    contractId: null as string | null,
  };
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [
            { id: company, slug: 'ecocut', name: 'EcoCut', role: 'owner', pending: false },
          ],
        },
      });
    if (path === '/api/entries/postgres/companies/' + company)
      return route.fulfill({
        json: {
          records: [{ id: job.jobId, displayLabel: job.label, salesStatus: 'accepted' }],
          nextCursor: null,
        },
      });
    const base = '/api/finance/postgres/companies/' + company;
    if (path === base + '/jobs')
      return route.fulfill({ json: { records: [job], nextCursor: null } });
    if (path === base + '/job') return route.fulfill({ json: job });
    if (path === base + '/accounts') {
      if (route.request().method() === 'GET')
        return route.fulfill({ json: account ? [account] : [] });
      const body = route.request().postDataJSON();
      account = { ...body, openingCents: String(body.openingCents) };
      return route.fulfill({ status: 201, json: { id: body.id } });
    }
    if (path === base + '/contracts') {
      const body = route.request().postDataJSON();
      job.contractId = body.id;
      contract = {
        ...body,
        history: [],
        balance: {
          status: 'active',
          agreedCents: body.agreedCents,
          receivedCents: 0,
          outstandingCents: body.agreedCents,
          creditDueCents: 0,
        },
      };
      return route.fulfill({ status: 201, json: contract });
    }
    if (path === base + '/contracts/' + job.contractId && route.request().method() === 'GET')
      return route.fulfill({ json: contract });
    if (path.endsWith('/changes')) {
      const body = route.request().postDataJSON();
      paymentIds.push(body.id);
      if (paymentIds.length === 1) return route.fulfill({ status: 503 });
      contract = {
        ...contract,
        history: [{ ...body, cents: String(body.cents) }],
        balance: {
          status: 'active',
          agreedCents: 100000,
          receivedCents: 25000,
          outstandingCents: 75000,
          creditDueCents: 0,
        },
      };
      return route.fulfill({ status: 201, json: contract });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('link', { name: 'Open workspace' }).click();
  await page.getByRole('link', { name: 'Finance' }).click();
  await page.getByText('Add account', { exact: true }).click();
  await page.getByLabel('Account name').fill('Bank');
  await page.getByLabel('Account type', { exact: true }).selectOption('bank');
  await page.getByRole('button', { name: 'Save account' }).click();
  await expect(page.getByText(/Bank · bank/)).toBeVisible();
  await page.getByRole('button', { name: 'Sample trim' }).click();
  await page.getByLabel('Agreed amount (CAD)').fill('1000.00');
  await page.getByRole('button', { name: 'Confirm contract' }).click();
  await page
    .getByLabel('Account', { exact: true })
    .selectOption((account as unknown as { id: string }).id);
  await page.getByLabel('Amount (CAD)', { exact: true }).fill('250.00');
  await page.getByRole('button', { name: 'Record change' }).click();
  await expect(page.getByRole('heading', { name: 'Check the last change' })).toBeFocused();
  await expect(page.getByLabel('Amount (CAD)', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Check saved history' }).press('Enter');
  await expect(page.getByRole('alert')).toContainText('not in the current history');
  expect(paymentIds).toHaveLength(1);
  await page.getByRole('button', { name: 'Retry original change' }).press('Enter');
  await expect(page.getByText('Partially paid', { exact: true })).toBeVisible();
  expect(paymentIds).toHaveLength(2);
  expect(paymentIds[0]).toBe(paymentIds[1]);
});
test('finance follows the authorized workspace on desktop and mobile', async ({ page }) => {
  const air = '00000000-0000-4000-8000-000000000002';
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [
            { id: company, slug: 'ecocut', name: 'EcoCut', role: 'owner', pending: false },
            { id: air, slug: 'ecoair', name: 'EcoAir', role: 'owner', pending: false },
          ],
        },
      });
    if (path.endsWith('/accounts')) return route.fulfill({ json: [] });
    if (path.endsWith('/jobs'))
      return route.fulfill({
        json: {
          records: [
            {
              jobId: 'one',
              acceptedAt: '2026-12-10T12:00:00Z',
              label: path.includes(air) ? 'Air service' : 'Lawn service',
            },
          ],
          nextCursor: null,
        },
      });
    return route.fulfill({ status: 404 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  for (const [id, name, width] of [
    [company, 'EcoCut', 1280],
    [air, 'EcoAir', 390],
    [company, 'EcoCut', 390],
  ] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/hub/workspace/' + id + '/finance');
    await expect(page.getByRole('link', { name: name + ' home' })).toHaveAttribute(
      'href',
      '/hub/workspace/' + id + '/home',
    );
    await expect(page).toHaveTitle(name + ' | Finance');
    await expect(
      page.getByRole('button', { name: id === air ? 'Air service' : 'Lawn service' }),
    ).toBeVisible();
    await expect(page.getByAltText('EcoCut logo')).toHaveCount(id === air ? 0 : 1);
    await expect(page.locator('main')).toHaveAttribute('data-company', name.toLowerCase());
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    if (process.env['ECOGRAND_FIN14_SCREENSHOTS'])
      await page.screenshot({
        path: process.env['ECOGRAND_FIN14_SCREENSHOTS'] + '/' + name + width + '.png',
        fullPage: true,
      });
  }
});

test('stale job links never default to another job or an unlinked bill', async ({ page }) => {
  const writes: string[] = [];
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== 'GET') writes.push(path);
    if (path === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [
            { id: company, slug: 'ecocut', name: 'EcoCut', role: 'owner', pending: false },
          ],
        },
      });
    if (path.endsWith('/jobs'))
      return route.fulfill({
        json: {
          records: [
            {
              jobId: 'different',
              contractId: 'other',
              label: 'Another contract',
              outstandingCents: 10000,
            },
          ],
          nextCursor: null,
        },
      });
    if (path.endsWith('/cash'))
      return route.fulfill({
        json: {
          accounts: [],
          counts: [],
          movements: [],
          activity: [],
          totals: { receipts: '0', spending: '0', proceeds: '0' },
        },
      });
    if (path.endsWith('/expenses')) return route.fulfill({ json: { categories: [], bills: [] } });
    if (path.endsWith('/accounts')) return route.fulfill({ json: [] });
    if (path.endsWith('/stock'))
      return route.fulfill({
        json: {
          jobs: [{ id: 'different', label: 'Another job' }],
          items: [
            { id: 'one', tag: 'M', name: 'Mulch', unit: 'bags', balance: '5000', minimum: '3000' },
          ],
          movements: [],
          repairs: [],
          expenses: [],
        },
      });
    return route.fulfill({ status: 404 });
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const open = (area: string) =>
    page.goto('/hub/workspace/' + company + '/' + area + '?job=missing');
  await open('cash');
  await expect(page.getByText(/no outstanding balance or is unavailable/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record split payment' })).toHaveCount(0);
  await open('expenses');
  await expect(page.getByRole('alert')).toContainText('job is unavailable');
  await expect(page.getByRole('button', { name: 'Save bill or expense' })).toBeDisabled();
  await open('stock');
  await expect(page.getByRole('alert')).toContainText('job is unavailable');
  await expect(page.getByRole('button', { name: 'Open stock' })).toBeDisabled();
  expect(writes).toEqual([]);
});

for (const width of [1440, 320]) {
  test(`a payment acknowledgement stays with its original company at ${width} px`, async ({
    page,
  }) => {
    const air = '00000000-0000-4000-8000-000000000002';
    let acknowledge!: () => void;
    const release = new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    const writes: string[] = [];
    const history: unknown[] = [];
    const workspace = (id: string) => '/hub/workspace/' + id;
    await page.setViewportSize({ width, height: 844 });

    await page.route('**/api/**', async (route) => {
      const req = route.request();
      const { pathname: path } = new URL(req.url());
      const cut = path.includes(company);
      const contract = () => ({
        id: 'same-contract',
        jobId: 'same-job',
        acceptedOn: '2026-01-01',
        dueOn: null,
        history: cut ? history : [],
        balance: {
          status: 'active',
          agreedCents: cut ? 45000 : 60000,
          receivedCents: cut && history.length ? 1000 : 0,
          outstandingCents: cut ? (history.length ? 44000 : 45000) : 60000,
          creditDueCents: 0,
        },
      });
      if (path === '/api/hub/companies')
        return route.fulfill({
          json: {
            canManage: false,
            companies: [
              { id: company, name: 'EcoCut', slug: 'ecocut', role: 'owner' },
              { id: air, name: 'EcoAir', slug: 'ecoair', role: 'owner' },
            ],
          },
        });
      if (path.endsWith('/accounts'))
        return route.fulfill({
          json: [
            {
              id: 'bank',
              name: cut ? 'Cut bank' : 'Air bank',
              kind: 'bank',
              openingCents: '0',
              openingOn: '2026-01-01',
            },
          ],
        });
      const job = {
        jobId: 'same-job',
        label: cut ? 'Cut customer' : 'Air customer',
        contractId: 'same-contract',
      };
      if (path.endsWith('/job')) return route.fulfill({ json: job });
      if (path.endsWith('/jobs'))
        return route.fulfill({ json: { records: [job], nextCursor: null } });
      if (path.endsWith('/same-contract')) return route.fulfill({ json: contract() });
      if (path.endsWith('/changes') && req.method() === 'POST') {
        writes.push(path);
        const command = req.postDataJSON();
        history.push({ ...command, cents: String(command.cents) });
        await release;
        return route.fulfill({ status: 201, json: contract() });
      }
      if (path.endsWith('/history'))
        return route.fulfill({ json: { hours: 0, open: 0, unverified: 0 } });
      return route.fulfill({ json: { records: [], nextCursor: null } });
    });

    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const link = (name: string) => page.getByRole('link', { name, exact: true });
    const contract = page.getByRole('region', { name: 'Contract details' });
    const outstanding = contract
      .locator('dl > div')
      .filter({ has: page.getByText('Outstanding', { exact: true }) })
      .getByRole('definition');
    try {
      await page.goto('/hub');
      await button('Sign in').press('Enter');
      await link('Open workspace').first().waitFor();
      await page.goto(workspace(company) + '/finance?job=same-job');
      await page.getByLabel('Amount (CAD)', { exact: true }).fill('10');
      await page.getByLabel('Account', { exact: true }).selectOption({ label: 'Cut bank' });
      await page.getByLabel('Reason or note').fill('Private payment note');
      await button('Record change').press('Enter');
      await expect(
        contract.getByRole('status').filter({ hasText: 'Saving this change' }),
      ).toBeVisible();
      await expect.poll(() => writes.length).toBe(1);

      await link('Company hub').press('Enter');
      await page.locator('a[href="' + workspace(air) + '/clients"]').click();
      await link('Finance').press('Enter');
      await button('Air customer').press('Enter');
      await expect(outstanding).toContainText('600.00');
      acknowledge();
      await expect(page.getByRole('region', { name: 'Confirm the saved change' })).toHaveCount(0);
      await expect(page.getByText(/Private payment note|Cut bank/)).toHaveCount(0);

      await page.goBack();
      await page.goBack();
      await page.goBack();
      await expect(page).toHaveURL(workspace(company) + '/finance?job=same-job');
      await expect(outstanding).toContainText('440.00');
      await expect(page.getByText(/Private payment note/)).toBeVisible();
      await expect(button('Retry original change')).toHaveCount(0);
      expect(writes).toEqual([
        '/api/finance/postgres/companies/' + company + '/contracts/same-contract/changes',
      ]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    } finally {
      acknowledge();
    }
  });
}

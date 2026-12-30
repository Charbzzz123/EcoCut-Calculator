import { expect, test } from '@playwright/test';

const companies = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'ecocut',
    name: 'EcoCut',
    role: 'owner',
    pending: false,
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    slug: 'ecoair',
    name: 'EcoAir',
    role: 'owner',
    pending: false,
  },
];

test('quick stats follow the selected company and link to its work', async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/hub/companies')
      return route.fulfill({ json: { companies, canManage: false } });
    if (path.startsWith('/api/dashboard/postgres/companies/')) {
      const cut = path.endsWith(companies[0].id);
      return route.fulfill({
        json: {
          open: cut ? 3 : 7,
          schedule: cut ? 2 : 0,
          lowStock: cut ? 1 : 4,
          retention: {
            settings: { revision: 0, months: null, timeZone: 'UTC' },
            due: { today: 0, overdue: 0 },
            inactivity: null,
          },
        },
      });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/hub');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  for (const [company, value] of [
    [companies[0], '3'],
    [companies[1], '7'],
  ] as const) {
    await page.goto('/hub/workspace/' + company.id + '/home');
    const card = page.getByRole('link', { name: /Open opportunities/ });
    await expect(card).toContainText(value);
    await expect(card).toHaveAttribute('href', '/hub/workspace/' + company.id + '/jobs?work=open');
    await expect(page.getByRole('link', { name: /To schedule/ })).toHaveAttribute(
      'href',
      '/hub/workspace/' + company.id + '/jobs?work=schedule',
    );
    await expect(page.getByRole('link', { name: /Low stock items/ })).toHaveAttribute(
      'href',
      '/hub/workspace/' + company.id + '/stock',
    );
    await expect(page.locator('main')).toHaveAttribute('data-company', company.slug);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByRole('link', { name: /To schedule/ })).toContainText('0');
});

test('returning customer report keeps the active company and recovers from load errors', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const air = companies[1];
  const services: (string | null)[] = [];
  let failure: 403 | 503 | null = null;
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const dashboard = '/api/dashboard/postgres/companies/' + air.id;
    if (url.pathname === '/api/hub/companies')
      return route.fulfill({ json: { companies, canManage: false } });
    if (url.pathname === dashboard)
      return route.fulfill({
        json: {
          open: 0,
          schedule: 0,
          lowStock: 0,
          retention: { settings: {}, due: { today: 0, overdue: 0 }, inactivity: null },
        },
      });
    if (url.pathname !== dashboard + '/retention/metrics') return route.fulfill({ status: 404 });
    services.push(url.searchParams.get('service'));
    if (failure) return route.fulfill({ status: failure });
    return route.fulfill({
      json: {
        periods: { ...Object.fromEntries(url.searchParams), timeZone: 'America/Toronto' },
        counts: {
          prior: 3,
          current: 3,
          returning: 2,
          selected: 0,
          attempted: 0,
          reached: 0,
          interested: 0,
          callbackBooked: 0,
          independentBooked: 0,
        },
        returningRate: 2 / 3,
      },
    });
  });
  await page.goto('/hub');
  await page.getByRole('button', { name: 'Sign in', exact: true }).press('Enter');
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: air.name }) })
    .getByRole('link', { name: 'Dashboard' })
    .press('Enter');
  await page.getByRole('link', { name: 'Returning customer report' }).press('Enter');
  await expect(page.getByText('66.7%')).toBeVisible();
  await expect(page).toHaveTitle('EcoAir | Returning customer report');
  await expect(page.locator('main')).toHaveAttribute('data-company', 'ecoair');
  const service = page.getByLabel('Service (optional)');
  const run = page.getByRole('button', { name: 'Run report' });
  await service.fill('Vent cleaning');
  failure = 503;
  await run.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('The report could not be loaded. Try again.');
  await expect(page.getByText('66.7%')).toHaveCount(0);
  await expect(service).toHaveValue('Vent cleaning');
  failure = null;
  await run.press('Enter');
  await expect(page.getByText('66.7%')).toBeVisible();
  await expect(page.getByText(/America\/Toronto · Vent cleaning/)).toBeVisible();
  expect(services).toEqual([null, 'Vent cleaning', 'Vent cleaning']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('link', { name: 'EcoAir home' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Company dashboard' })).toBeVisible();

  await page.getByRole('link', { name: 'Returning customer report' }).press('Enter');
  await expect(page.getByText('66.7%')).toBeVisible();
  failure = 403;
  await run.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('You do not have access to this workspace.');
  await expect(run).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Company dashboard' })).toHaveCount(0);
  await expect(page.getByText('66.7%')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Company hub' })).toBeVisible();
});

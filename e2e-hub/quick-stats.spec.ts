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

import { expect, test } from '@playwright/test';
const company = '00000000-0000-4000-8000-000000000001';
test('inventory saves safely and keeps retired equipment searchable', async ({ page }) => {
  let category: Record<string, unknown> | null = null;
  let item: Record<string, unknown> | null = null;
  const requests: string[] = [];
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname;
    if (path === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [
            { id: company, slug: 'ecocut', name: 'EcoCut', role: 'owner', pending: false },
          ],
        },
      });
    const base = '/api/inventory/postgres/companies/' + company;
    if (path === '/api/employees/postgres/companies/' + company + '/roster')
      return route.fulfill({ json: { records: [], nextCursor: null } });
    if (path === base + '/categories') {
      if (route.request().method() === 'GET')
        return route.fulfill({ json: category ? [category] : [] });
      const b = route.request().postDataJSON();
      category = { id: b.requestId, ...b.data, revision: 1 };
      return route.fulfill({ status: 201, json: category });
    }
    if (path === base + '/items') {
      if (route.request().method() === 'GET')
        return route.fulfill({ json: { records: item ? [item] : [], nextCursor: null } });
      const b = route.request().postDataJSON();
      requests.push(b.requestId);
      if (requests.length === 1) return route.fulfill({ status: 503 });
      item = { id: b.requestId, ...b.data, tag: 'EQ-' + b.requestId.toUpperCase(), revision: 1 };
      return route.fulfill({ status: 201, json: item });
    }
    if (path.startsWith(base + '/items/') && route.request().method() === 'PATCH') {
      const b = route.request().postDataJSON();
      item = { ...item, ...b.data, revision: 2 };
      return route.fulfill({ json: item });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('link', { name: 'Inventory', exact: true }).click();
  await page.getByRole('button', { name: 'Add category' }).click();
  await page.getByLabel('Category name').fill('Mowers');
  await page.getByRole('button', { name: 'Save category' }).click();
  await expect(page.getByText('Category saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Add equipment' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Mower one');
  await page.getByRole('button', { name: 'Save equipment' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Save equipment' }).click();
  await expect(page.getByText('Equipment saved.')).toBeVisible();
  expect(requests[0]).toBe(requests[1]);
  await page.getByRole('button', { name: 'Edit equipment' }).click();
  await page.getByLabel('Equipment status').selectOption('retired');
  await page.getByLabel('Reason for status change').fill('Worn out');
  await page.getByRole('button', { name: 'Save equipment' }).click();
  await expect(page.getByText('Equipment saved.')).toBeVisible();
  await page.getByLabel('Filter status').selectOption('');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('Mower one')).toBeVisible();
});

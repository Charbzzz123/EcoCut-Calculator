import { expect, test } from '@playwright/test';

test('a retried lead opens the saved job and returns to the same page and filter on mobile', async ({
  page,
}) => {
  const company = '00000000-0000-4000-8000-000000000001';
  const base = '/api/entries/postgres/companies/' + company;
  const keys: string[] = [];
  const job = {
    id: 'new-job',
    displayLabel: 'Kai Example - Trim',
    salesStatus: 'open',
    form: { address: '23 Synthetic Lane' },
  };
  const listQueries: string[] = [];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [{ id: company, slug: 'ecocut', role: 'owner', name: 'EcoCut' }],
        },
      });
    if (pathname === base && request.method() === 'POST') {
      keys.push(request.headers()['idempotency-key']);
      if (keys.length === 1) return route.abort('failed');
      return route.fulfill({ json: job });
    }
    if (pathname === base + '/new-job') return route.fulfill({ json: job });
    if (pathname === base + '/new-job/accept') {
      job.salesStatus = 'accepted';
      return route.fulfill({ json: job });
    }
    if (pathname === base + '/new-job/calendar')
      return route.fulfill({ json: { calendar: null, revision: '0' } });
    if (pathname === base) {
      if (searchParams.has('dispatch'))
        return route.fulfill({
          json: { records: [], timeZone: 'UTC', now: new Date().toISOString() },
        });
      listQueries.push(searchParams.toString());
      const second = searchParams.has('after');
      return route.fulfill({
        json: {
          records: [
            {
              id: second ? 'two' : 'one',
              displayLabel: second ? 'Second record' : 'First record',
              salesStatus: 'open',
            },
          ],
          nextCursor: second ? null : 'one',
        },
      });
    }
    return route.fulfill({ status: 404 });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('/hub');
  await button('Sign in').click();
  await page.getByRole('link', { name: 'Open workspace' }).waitFor();
  await page.goto('/hub/workspace/' + company + '/jobs?work=open');
  await button('Next page').click();
  await expect(page.getByText('Second record')).toBeVisible();
  await page.getByText('Add warm lead').click();
  for (const [name, value] of Object.entries({
    'First name': 'Kai',
    'Last name': 'Example',
    Address: '23 Synthetic Lane',
    'Job type': 'Trim',
    'Job value': '450',
  }))
    await page.getByLabel(name, { exact: true }).fill(value);
  await button('Save lead').click();
  await expect(page.getByRole('alert')).toContainText('Retry the same details');
  await button('Retry original lead').click();
  await expect(page.getByRole('heading', { name: 'Lead saved' })).toBeFocused();
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0], keys[0]]);
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await expect(page.getByText(job.displayLabel)).toBeVisible();
  await button('Accept opportunity').click();
  await button('Schedule or move').click();
  const editor = page.getByRole('region', { name: 'Local booking' });
  await expect(editor).toContainText(job.displayLabel);
  await expect(editor).toContainText(job.form.address);
  await expect(editor.getByRole('heading')).toBeFocused();
  await button('Cancel').click();
  await page.reload();
  await expect(button('Schedule or move')).toBeVisible();
  await page.getByRole('link', { name: /Back to open opportunities/ }).click();
  await expect(page.getByText('Second record')).toBeVisible();
  expect(listQueries.at(-1)).toBe('salesStatus=open&after=one');
  await page.getByRole('link', { name: 'To schedule', exact: true }).click();
  await expect(page.getByText('First record')).toBeVisible();
  expect(listQueries.at(-1)).toBe('toSchedule=1');
  expect(keys).toHaveLength(2);
});

test('sign-out clears an unresolved lead from the next session', async ({ page }) => {
  const company = '00000000-0000-4000-8000-000000000001';
  const jobs = '/hub/workspace/' + company + '/jobs';
  let attempts = 0;
  await page.route('**/api/**', (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [
            {
              id: company,
              slug: 'ecocut',
              role: 'owner',
              name: 'EcoCut',
            },
          ],
        },
      });
    if (route.request().method() === 'POST') {
      attempts++;
      return route.abort('failed');
    }
    return route.fulfill({
      json: searchParams.has('dispatch')
        ? { records: [], nextCursor: null, now: new Date().toISOString(), timeZone: 'UTC' }
        : { records: [], nextCursor: null },
    });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  await page.goto('/hub');
  await button('Sign in').click();
  await link('Open workspace').click();
  await link('jobs').click();
  await expect(page).toHaveURL(jobs);
  await page.getByText('Add warm lead', { exact: true }).click();
  for (const [label, value] of Object.entries({
    'First name': 'Unresolved',
    'Last name': 'Fixture',
    Address: '3 Example Lane',
    'Job type': 'Trim',
    'Job value': '150',
  }))
    await page.getByLabel(label, { exact: true }).fill(value);
  await button('Save lead').click();
  await expect(button('Retry original lead')).toBeVisible();
  await link('Company hub').click();
  await button('Sign out').click();
  await button('Sign in').click();
  await link('Open workspace').click();
  await link('jobs').click();
  await expect(page.getByRole('list', { name: 'Workspace records' })).toBeVisible();
  await expect(button('Retry original lead')).toHaveCount(0);
  await page.getByText('Add warm lead', { exact: true }).click();
  await expect(page.getByLabel('First name', { exact: true })).toHaveValue('');
  expect(attempts).toBe(1);
});

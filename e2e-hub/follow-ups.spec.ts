import { expect, test } from '@playwright/test';

const company = '00000000-0000-4000-8000-000000000001';

test('follow-ups can be set, rescheduled and completed with history', async ({ page }) => {
  const row = {
    id: 'opportunity',
    clientName: 'Sample Client',
    jobType: 'Trim',
    salesStatus: 'accepted',
    eligible: true,
    revision: null as number | null,
    kind: null as string | null,
    action: null as string | null,
    dueOn: null as string | null,
    notes: null as string | null,
  };
  const history: Record<string, unknown>[] = [];
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [
            { id: company, slug: 'ecocut', name: 'EcoCut', role: 'owner', pending: false },
          ],
        },
      });
    if (path === '/api/follow-ups/postgres/companies/' + company)
      return route.fulfill({
        json: { records: [row], nextCursor: null, today: '2027-01-15', timeZone: 'UTC' },
      });
    if (path.endsWith('/opportunity/history'))
      return route.fulfill({ json: { records: [...history].reverse(), nextBefore: null } });
    if (path.endsWith('/opportunity') && route.request().method() === 'POST') {
      const command = route.request().postDataJSON();
      expect(command.revision).toBe(row.revision ?? 0);
      Object.assign(row, {
        revision: command.revision + 1,
        kind: command.kind,
        ...(command.kind === 'complete'
          ? {}
          : { action: command.action, dueOn: command.dueOn, notes: command.notes }),
      });
      history.push({ ...row, recordedAt: '2027-01-01T12:00:00Z' });
      return route.fulfill({ json: row });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/hub');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('link', { name: 'Open workspace' }).click();
  await page.getByRole('link', { name: 'Follow-ups' }).click();
  await expect(page).toHaveTitle('EcoCut | Follow-ups');
  await expect(page.locator('main')).toHaveAttribute('data-company', 'ecocut');
  await page.getByRole('button', { name: 'Set next action' }).click();
  await page.getByLabel('Next action').fill('Call for date');
  await page.getByLabel('Due date').fill('2027-01-15');
  await page.getByLabel('Notes (optional)').fill('Ask about access');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Reschedule' }).click();
  await page.getByLabel('Due date').fill('2027-01-16');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Reschedule' }).click();
  await page.getByRole('button', { name: 'Mark complete' }).click();
  await expect(page.getByText('accepted · Completed')).toBeVisible();
  await page.getByRole('button', { name: 'View history' }).click();
  await expect(page.getByText('Ask about access').first()).toBeVisible();
  expect(history.map((item) => item['kind'])).toEqual(['create', 'reschedule', 'complete']);
});

test('follow-up day filters use the company day when the browser is already on tomorrow', async ({
  browser,
}) => {
  const context = await browser.newContext({ timezoneId: 'Asia/Tokyo' });
  try {
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2027-01-16T02:00:00Z'));
    const due = (id: string, date: string) => ({
      id,
      clientName: id,
      kind: 'create',
      action: 'Call for date',
      revision: 1,
      dueOn: date,
    });
    await page.route('**/api/**', (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/api/hub/companies')
        return route.fulfill({
          json: {
            canManage: false,
            companies: [{ id: company, slug: 'ecocut', name: 'EcoCut', role: 'owner' }],
          },
        });
      if (pathname === '/api/follow-ups/postgres/companies/' + company)
        return route.fulfill({
          json: {
            timeZone: 'America/Toronto',
            today: '2027-01-15',
            records: [
              due('Earlier', '2027-01-14'),
              due('Current', '2027-01-15'),
              due('Upcoming', '2027-01-16'),
            ],
            nextCursor: null,
          },
        });
      return route.fulfill({ status: 404 });
    });

    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto('/hub');
    await page.getByRole('button', { name: 'Sign in', exact: true }).press('Enter');
    await page.getByRole('link', { name: 'Open workspace' }).press('Enter');
    await page.getByRole('link', { name: 'Follow-ups' }).press('Enter');
    await page.getByRole('button', { name: 'Due today' }).press('Enter');
    await expect(page.getByRole('article')).toHaveText([/Current/]);
    await expect(page.getByText('Dates use America/Toronto')).toBeVisible();
    await page.getByRole('button', { name: 'Overdue' }).press('Enter');
    await expect(page.getByRole('article')).toHaveText([/Earlier/]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  } finally {
    await context.close();
  }
});

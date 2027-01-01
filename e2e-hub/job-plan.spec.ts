import { expect, test } from '@playwright/test';

test('mobile dispatch separates moving, confirming early starts and clocking in', async ({
  page,
}) => {
  const company = '00000000-0000-4000-8000-000000000001';
  const now = '2026-06-01T13:00:00.000Z';
  const iso = (mins: number) => new Date(Date.parse(now) + mins * 60000).toISOString();
  const job = (id: string, offset: number) => ({
    id,
    displayLabel: id,
    salesStatus: 'accepted',
    form: { address: '13 Synthetic Lane' },
    calendarRevision: '1',
    calendar: { start: iso(offset), end: iso(offset + 60) },
  });
  const far = job('River', 43200);
  const rows = [far, job('Mika', 70), job('Ash', -150), job('Dana', -30)];
  const writes: string[] = [];
  let started: unknown;
  let readinessReads = 0;
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const { pathname: path, searchParams } = new URL(request.url());
    if (request.method() !== 'GET') writes.push(request.method());
    if (path === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [{ id: company, name: 'EcoCut', slug: 'ecocut', role: 'owner' }],
        },
      });
    if (searchParams.has('dispatch'))
      return route.fulfill({
        json: { timeZone: 'America/Toronto', now, records: rows, nextCursor: null },
      });
    if (path.endsWith('/River/calendar')) {
      if (request.method() === 'PATCH') {
        const { start, end, reviewedStart } = request.postDataJSON();
        expect(reviewedStart).toBe(far.calendar.start);
        far.calendar = { start, end };
        far.calendarRevision = '2';
      }
      return route.fulfill({ json: { calendar: far.calendar, revision: far.calendarRevision } });
    }
    if (path.endsWith('/River')) return route.fulfill({ json: far });
    if (path.endsWith('/readiness') && ++readinessReads === 1)
      return route.fulfill({ status: 503 });
    if (path.endsWith('/readiness'))
      return route.fulfill({
        json: ['Available', 'Busy', 'Overlap', 'Inactive'].map((fullName, i) => ({
          fullName,
          employeeId: String(i),
          status: i === 3 ? 'inactive' : 'active',
          readinessState: i === 1 ? 'scheduled' : 'available',
          upcomingWindows:
            i === 2 ? [{ startAt: iso(20), endAt: iso(85), siteLabel: 'Oak Lane' }] : [],
        })),
      });
    if (path.endsWith('/assignments/start-next-job')) {
      started = request.postDataJSON();
      Object.assign(far, { execution: { status: 'running' } });
      return route.fulfill({ json: {} });
    }
    return route.fulfill({ status: 404 });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/hub');
  await button('Sign in').click();
  await page.getByRole('link', { name: 'Open workspace' }).waitFor();
  await page.goto('/hub/workspace/' + company + '/jobs?work=next');
  const items = page.getByRole('listitem');
  await expect(items).toContainText(['Dana', 'Mika', 'River']);
  await button('Missed (1)').click();
  await expect(items).toContainText(['Ash']);
  await button('Back to next up').click();
  await page.getByLabel('Booking date').fill('2026-07-01');
  await expect(items).toHaveCount(1);
  await expect(button('Assign crew')).toHaveCount(0);
  await button('Move to today').click();
  await expect(page.getByLabel('Start', { exact: true })).toHaveValue('2026-06-01T11:10');
  await button('Cancel').click();
  expect(writes).toEqual([]);
  await button('Move to today').click();
  await button('Save booking').click();
  await expect(items).toContainText(['Later today']);
  expect(writes).toEqual(['PATCH']);
  await button('Assign crew').press('Enter');
  await expect(page.getByRole('alert')).toContainText('Crew availability could not be loaded');
  await expect(button('Start job')).toBeDisabled();
  expect(writes).toEqual(['PATCH']);
  await button('Retry crew availability').press('Enter');
  await expect(page.getByRole('heading', { name: 'Start River' })).toBeFocused();
  await expect(page.getByLabel(/Overlap.*Oak Lane/)).toBeDisabled();
  await expect(page.getByLabel(/Busy/)).toBeDisabled();
  await expect(page.getByText('Inactive')).toHaveCount(0);
  await page.getByLabel('Available', { exact: true }).check();
  await expect(button('Start job')).toBeDisabled();
  await page.getByLabel('Confirm early start').check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await button('Start job').click();
  await expect(items).toContainText(['In progress']);
  expect(started).toMatchObject({
    jobEntryId: 'River',
    employeeIds: ['0'],
    expectedBookingRevision: '2',
    confirmEarlyStart: true,
  });
  await page.getByRole('link', { name: '← Back to next up' }).click();
  await expect(page.getByText('Job started.', { exact: false })).toHaveCount(0);
});

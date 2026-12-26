import { expect, test } from '@playwright/test';

const cut = '00000000-0000-4000-8000-000000000001';
const air = '00000000-0000-4000-8000-000000000002';

for (const scenario of ['crew', 'jobs', 'runs', 'conflict', 'lost']) {
  const section = ['conflict', 'lost'].includes(scenario) ? 'jobs' : scenario;
  const title =
    scenario === 'lost'
      ? 'an interrupted clock-in leads to the saved job clocks without a second write'
      : scenario === 'conflict'
        ? 'dispatch shows the appointment and keeps a rejected start visible after refresh'
        : `company switch clears the ${section} draft`;
  test(title, async ({ page }) => {
    const writes: string[] = [];
    await page.route('**/api/**', (route) => {
      const request = route.request();
      if (new URL(route.request().url()).searchParams.has('dispatch'))
        return route.fulfill({
          json: { records: [], timeZone: 'UTC', now: '2099-01-01T10:10:00Z' },
        });
      if (route.request().url().endsWith('/readiness'))
        return route.fulfill({
          json: [
            {
              employeeId: 'person',
              fullName: 'Cut worker',
              status: 'active',
              readinessState: 'available',
              upcomingWindows: [],
            },
          ],
        });
      const path = new URL(request.url()).pathname;
      if (request.method() !== 'GET') writes.push(path);
      if (path.endsWith('/assignments/start-next-job')) {
        if (scenario === 'lost') return route.abort('failed');
        return route.fulfill({ status: 409, json: { message: 'Crew unavailable' } });
      }
      if (path === '/api/hub/companies')
        return route.fulfill({
          json: {
            canManage: false,
            companies: [
              { id: cut, name: 'EcoCut', slug: 'ecocut', role: 'owner' },
              { id: air, name: 'EcoAir', slug: 'ecoair', role: 'owner' },
            ],
          },
        });
      const record = path.endsWith('/roster')
        ? { id: 'person', fullName: 'Cut worker', status: 'active' }
        : {
            id: 'work',
            execution: scenario === 'lost' && writes.length ? { status: 'running' } : undefined,
            displayLabel: 'Cut booking',
            members: [
              { id: 'work', name: 'Cut worker', active: true, status: 'scheduled' },
              { id: 'other', name: 'Other worker', active: true, status: 'scheduled' },
            ],
            calendarRevision: '2',
            salesStatus: 'accepted',
            calendar: { start: '2099-01-01T10:00:00Z', end: '2099-01-01T11:00:00Z' },
            runStartedAt: '2099-01-01T10:00:00Z',
          };
      return route.fulfill({
        json: { records: path.includes(cut) ? [record] : [], nextCursor: null },
      });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.locator('a[href="/hub/workspace/' + cut + '/clients"]').click();
    await page.getByRole('link', { name: section, exact: true }).click();
    if (section === 'crew') {
      await page.getByText('Add crew member').click();
      await page.getByLabel('First name').fill('Private');
      await page.getByLabel('Hourly rate').fill('37');
    } else if (section === 'jobs') {
      await page.getByRole('button', { name: 'Assign crew' }).click();
      await page.getByLabel('Cut worker').check();
      await expect(page.getByRole('button', { name: 'Start job' })).toBeEnabled();
      if (scenario === 'lost') {
        const start = page.getByRole('button', { name: 'Start job', exact: true });
        await start.dblclick();
        await expect(page.getByRole('alert')).toContainText('Start could not be confirmed');
        await expect(page.getByRole('button', { name: 'Assign crew' })).toHaveCount(0);
        await page.getByRole('link', { name: 'Check job clocks' }).click();
        await expect(page).toHaveURL(/runs\?job=work$/);
        await expect(page.getByText(/2 on the clock/)).toBeVisible();
        expect(writes).toHaveLength(1);
        return;
      }
      if (scenario === 'conflict') {
        const panel = page.getByRole('region', { name: 'Start job' });
        await page.getByRole('button', { name: 'Start job', exact: true }).click();
        await expect(panel).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Assign crew' })).toBeVisible();
        await expect(page.getByRole('alert')).toContainText('Job did not start');
        await page.getByRole('button', { name: 'Assign crew' }).click();
        await expect(panel).toContainText('2099');
        await expect(panel).toContainText('clock in now');
        expect(writes).toEqual([
          '/api/employees/postgres/companies/' + cut + '/assignments/start-next-job',
        ]);
        return;
      }
    } else {
      await page.getByRole('button', { name: 'Clock out Cut worker early' }).click();
      await page.getByLabel('Note').fill('Private');
    }
    await page.getByLabel('Company', { exact: true }).selectOption(air);
    await expect(page.getByRole('heading', { name: 'EcoAir', exact: true })).toBeVisible();
    await expect(page.getByText('No records found.')).toBeVisible();
    await expect(page.getByLabel('Company', { exact: true })).toHaveValue(air);
    await expect(page.locator('input[name="runNote"]')).toHaveCount(0);
    await expect(page.getByText(/Cut booking|Cut worker/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Start job|Confirm/ })).toHaveCount(0);
    if (section === 'crew') {
      await expect(page.locator('input[name="crewFirst"]')).toHaveValue('');
      await expect(page.locator('input[name="crewRate"]')).toHaveValue('0');
    }
    expect(writes).toEqual([]);
  });
}

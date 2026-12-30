import { expect, test } from '@playwright/test';

const cut = '00000000-0000-4000-8000-000000000001';
const air = '00000000-0000-4000-8000-000000000002';

test('switching workspaces discards late responses and keeps the picker available', async ({
  page,
}) => {
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [
            { id: cut, slug: 'ecocut', name: 'EcoCut', role: 'owner', pending: false },
            { id: air, slug: 'ecoair', name: 'EcoAir', role: 'owner', pending: false },
          ],
        },
      });
    if (path.includes('/clients/postgres/companies/' + cut)) {
      await held;
      try {
        await route.fulfill({
          json: { records: [{ fullName: 'EcoCut private record' }], nextCursor: null },
        });
      } catch {
        /* Cancelled on switch. */
      }
      return;
    }
    if (path.includes('/clients/postgres/companies/' + air))
      return route.fulfill({
        json: { records: [{ fullName: 'EcoAir private record' }], nextCursor: null },
      });
    return route.fulfill({ status: 404 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose a company' })).toBeVisible();
  await page.getByRole('link', { name: 'Open workspace' }).first().click();
  await page.getByLabel('Company', { exact: true }).selectOption(air);
  await expect(page.getByText('EcoAir private record')).toBeVisible();
  release?.();
  await expect(page.getByText('EcoCut private record')).toHaveCount(0);
  await page.getByRole('link', { name: 'Company hub' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to EcoGrand CRM' })).toBeVisible();
});

test('a client search keeps the company picker available during an access refresh', async ({
  page,
}) => {
  let holdNextAccessCheck = false;
  let checkingAccess = false;
  let releaseAccess!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseAccess = resolve;
  });
  const searches: string[] = [];
  await page.setViewportSize({ width: 320, height: 844 });
  await page.route('**/api/**', async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/api/hub/companies') {
      const response = {
        json: {
          canManage: false,
          companies: [
            { id: cut, slug: 'ecocut', name: 'EcoCut', role: 'owner' },
            { id: air, slug: 'ecoair', name: 'EcoAir', role: 'owner' },
          ],
        },
      };
      if (holdNextAccessCheck) {
        holdNextAccessCheck = false;
        checkingAccess = true;
        await release;
        // This response belongs to the access refresh cancelled by the company switch.
        await route.fulfill(response).catch(() => undefined);
        return;
      }
      return route.fulfill(response);
    }
    if (pathname.startsWith('/api/clients/postgres/companies/')) {
      const company = pathname.endsWith(cut) ? 'EcoCut' : 'EcoAir';
      const search = searchParams.get('q');
      if (search) searches.push(company + '/' + search);
      return route.fulfill({
        json: {
          records: [{ fullName: company + (search ? ' filtered record' : ' directory record') }],
          nextCursor: null,
        },
      });
    }
    return route.fulfill({ status: 404 });
  });

  try {
    await page.goto('/hub');
    await page.getByRole('button', { name: 'Sign in', exact: true }).press('Enter');
    await page.locator('a[href="/hub/workspace/' + cut + '/clients"]').press('Enter');
    await expect(page.getByText('EcoCut directory record')).toBeVisible();
    const company = page.getByLabel('Company', { exact: true });
    const search = page.getByRole('textbox', { name: 'Search clients' });
    holdNextAccessCheck = true;
    await search.fill('Cut search');
    await page.getByRole('button', { name: 'Apply filters', exact: true }).press('Enter');
    await expect.poll(() => checkingAccess).toBe(true);
    await expect(page.getByText('Loading workspace…')).toBeVisible();
    await expect(company).toHaveValue(cut);
    await company.selectOption(air);
    await expect(page.getByText('EcoAir directory record')).toBeVisible();
    await expect(search).toHaveValue('');
    releaseAccess();
    expect(searches).toEqual([]);

    await page.goBack();
    await expect(page.getByText('EcoCut filtered record')).toBeVisible();
    await expect(search).toHaveValue('Cut search');
    expect(searches).toEqual(['EcoCut/Cut search']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  } finally {
    releaseAccess();
  }
});

test('access requests and manager decisions show current state', async ({ page }) => {
  let pending = false;
  let approved = false;
  const company = {
    id: cut,
    slug: 'ecocut',
    name: 'EcoCut',
    role: null as string | null,
    pending: false,
  };
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: true,
          companies: [{ ...company, pending, role: approved ? 'owner' : null }],
        },
      });
    if (path.endsWith('/request')) {
      pending = true;
      return route.fulfill({ status: 201, json: { requested: true } });
    }
    if (path === '/api/hub/administration')
      return route.fulfill({
        json: {
          requests: pending
            ? [
                {
                  id: 'request',
                  companyId: cut,
                  companyName: 'EcoCut',
                  userId: 'user',
                  subject: 'test-user',
                },
              ]
            : [],
          members: [],
        },
      });
    if (path.endsWith('/review')) {
      pending = false;
      approved = true;
      return route.fulfill({ status: 201, json: { reviewed: true } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/hub');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Request access' }).click();
  await expect(page.getByText('Access request pending')).toBeVisible();
  await page.getByRole('button', { name: 'Approve' }).click();
  await page
    .getByRole('dialog', { name: 'Grant owner access?' })
    .getByRole('button', { name: 'Grant access' })
    .click();
  await expect(page.getByRole('link', { name: 'Open workspace' })).toBeVisible();
});

test('Client Book closes when access is revoked between the membership check and data load', async ({
  page,
}) => {
  await page.route('**/api/hub/companies', (route) =>
    route.fulfill({
      json: {
        canManage: false,
        companies: [{ id: cut, slug: 'ecocut', name: 'EcoCut', role: 'owner', pending: false }],
      },
    }),
  );
  await page.route('**/api/clients/postgres/companies/' + cut, (route) =>
    route.fulfill({ status: 403, json: {} }),
  );
  await page.goto('/hub');
  await page.getByRole('button', { name: 'Sign in', exact: true }).press('Enter');
  await page.getByRole('link', { name: 'Open workspace', exact: true }).press('Enter');
  const warning = page.getByRole('alert');
  await expect(warning).toHaveText('You do not have access to this workspace.');
  await expect(warning).toBeFocused();
  await expect(page.getByRole('navigation', { name: 'Workspace sections' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Client Book' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Company hub', exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Choose a company' })).toBeVisible();
});

test('workspace opens client history and schedules an accepted job with its revision', async ({
  page,
}) => {
  let saved: unknown;
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [{ id: cut, slug: 'ecocut', name: 'EcoCut', role: 'owner', pending: false }],
        },
      });
    if (path === '/api/clients/postgres/companies/' + cut)
      return route.fulfill({
        json: { records: [{ clientId: 'client', fullName: 'Test Client' }], nextCursor: null },
      });
    if (path === '/api/clients/postgres/companies/' + cut + '/client')
      return route.fulfill({
        json: {
          fullName: 'Test Client',
          address: 'Synthetic address',
          phone: '5550100',
          history: [
            {
              entryId: 'job',
              displayLabel: 'Trim job',
              salesStatus: 'accepted',
              jobValue: '100',
              location: 'North test site',
            },
            {
              entryId: 'different-job',
              displayLabel: 'Trim job',
              salesStatus: 'accepted',
              jobValue: '100',
              location: 'South test site',
            },
          ],
          nextCursor: null,
        },
      });
    if (path === '/api/entries/postgres/companies/' + cut)
      return route.fulfill({
        json: {
          records: [{ id: 'job', displayLabel: 'Trim job', salesStatus: 'accepted' }],
          nextCursor: null,
        },
      });
    if (path.endsWith('/job'))
      return route.fulfill({
        json: {
          id: 'job',
          displayLabel: 'Trim job',
          salesStatus: 'accepted',
          form: { address: 'North test site' },
        },
      });
    if (path.endsWith('/job/calendar')) {
      if (route.request().method() === 'GET')
        return route.fulfill({ json: { calendar: null, revision: '3' } });
      saved = route.request().postDataJSON();
      return route.fulfill({ json: {} });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('link', { name: 'Open workspace' }).click();
  const history = page.getByRole('button', { name: 'View history' });
  await history.press('Enter');
  await expect(page.getByRole('heading', { name: 'Test Client' })).toBeFocused();
  await expect(page.getByText('Synthetic address')).toBeVisible();
  await page.getByRole('button', { name: 'Close history' }).press('Enter');
  await expect(history).toBeFocused();
  await history.press('Enter');
  const visit = page.getByRole('listitem').filter({ hasText: 'North test site' });
  await visit.getByRole('link', { name: 'Open job' }).press('Enter');
  await expect(page).toHaveURL(/jobs\?job=job$/);
  await expect(page.getByRole('listitem').filter({ hasText: 'Trim job' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Schedule or move' }).click();
  await page.getByLabel('Start', { exact: true }).fill('2099-06-01T10:00');
  await page.getByLabel('End', { exact: true }).fill('2099-06-01T11:00');
  await page.getByRole('button', { name: 'Save booking' }).click();
  await expect
    .poll(() => saved)
    .toMatchObject({ expectedRevision: '3', start: expect.any(String), end: expect.any(String) });
});

test('crew assignment and completion use the selected company', async ({ page }) => {
  let started: unknown;
  let ended = false;
  await page.route('**/api/**', async (route) => {
    if (new URL(route.request().url()).searchParams.has('dispatch'))
      return route.fulfill({ json: { records: [], timeZone: 'UTC', now: '2099-06-01T10:10:00Z' } });
    if (route.request().url().endsWith('/readiness'))
      return route.fulfill({
        json: [
          {
            employeeId: 'crew',
            fullName: 'Test Crew',
            status: 'active',
            readinessState: 'available',
            upcomingWindows: [],
          },
        ],
      });
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [{ id: cut, slug: 'ecocut', name: 'EcoCut', role: 'owner', pending: false }],
        },
      });
    if (path === '/api/entries/postgres/companies/' + cut)
      return route.fulfill({
        json: {
          records: [
            {
              id: 'job',
              displayLabel: 'Trim job',
              salesStatus: 'accepted',
              form: { address: 'Synthetic address' },
              calendarRevision: '7',
              calendar: { start: '2099-06-01T10:00:00Z', end: '2099-06-01T11:00:00Z' },
            },
          ],
          nextCursor: null,
        },
      });
    if (path === '/api/employees/postgres/companies/' + cut + '/roster')
      return route.fulfill({
        json: {
          records: [{ id: 'crew', fullName: 'Test Crew', status: 'active' }],
          nextCursor: null,
        },
      });
    if (path.endsWith('/assignments/start-next-job')) {
      started = route.request().postDataJSON();
      return route.fulfill({ status: 201, json: {} });
    }
    if (path === '/api/employees/postgres/companies/' + cut + '/history')
      return route.fulfill({
        json: {
          records: [
            {
              id: 'run',
              members: [
                {
                  id: 'history',
                  active: !ended,
                  name: 'Test Crew',
                  status: ended ? 'completed' : 'scheduled',
                  hours: ended ? 1 : null,
                },
              ],
              displayLabel: 'Trim job',
              runStartedAt: '2099-06-01T10:00:00Z',
              runEndedAt: ended ? '2099-06-01T11:00:00Z' : null,
            },
          ],
          nextCursor: null,
        },
      });
    if (path.endsWith('/history/history/end')) {
      ended = true;
      return route.fulfill({ status: 201, json: {} });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('link', { name: 'Open workspace' }).click();
  await page.getByRole('link', { name: 'jobs' }).click();
  await page.getByRole('button', { name: 'Assign crew' }).click();
  await page.getByRole('checkbox', { name: 'Test Crew' }).check();
  await page.getByRole('button', { name: 'Start job', exact: true }).click();
  await expect
    .poll(() => started)
    .toMatchObject({
      jobEntryId: 'job',
      employeeIds: ['crew'],
      startImmediately: true,
      expectedBookingRevision: '7',
    });
  await page.getByRole('link', { name: 'View runs', exact: true }).click();
  await expect(page).toHaveURL(/runs\?job=job$/);
  await page.getByRole('button', { name: 'Finish job' }).click();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => ended).toBe(true);
});

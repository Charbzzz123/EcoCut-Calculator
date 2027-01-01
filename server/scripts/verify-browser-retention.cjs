const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const { Pool } = require('pg');
const { chromium, expect } = require('@playwright/test');
const { randomUUID } = require('node:crypto');
async function verifyBrowserRetention({
  admin,
  Test,
  EntraTokenVerifier,
  SYNTHETIC_POSTGRES_POOL,
  verifyAuthorization,
  databaseUrl,
  ownerToken,
  scope,
}) {
  const pool = new Pool({ connectionString: databaseUrl.href });
  let app, browser;
  try {
    const module = await Test.createTestingModule({
      imports: [
        require('../src/auth/auth.module').AuthModule,
        require('../src/postgres/synthetic-postgres.module')
          .SyntheticPostgresModule,
        require('../src/hub/company-hub.module').CompanyHubModule,
        require('../src/entries/postgres-entries.module').PostgresEntriesModule,
      ],
      providers: [
        {
          provide: require('@nestjs/core').APP_GUARD,
          useClass: require('../src/security/company-api.guard')
            .CompanyApiGuard,
        },
      ],
    })
      .overrideProvider(SYNTHETIC_POSTGRES_POOL)
      .useValue(pool)
      .overrideProvider(EntraTokenVerifier)
      .useValue({ verifyAuthorization })
      .compile();
    app = module.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    const root = join(__dirname, '../../dist/hub-rehearsal/browser');
    const index = readFileSync(join(root, 'index.html'), 'utf8');
    app.useStaticAssets(root, { index: false });
    app
      .getHttpAdapter()
      .getInstance()
      .get(
        [
          '/',
          '/hub',
          '/hub/workspace/:companyId/retention',
          '/hub/workspace/:companyId/callbacks',
          '/hub/workspace/:companyId/retention/:clientId',
          '/hub/workspace/:companyId/home',
          '/hub/workspace/:companyId/retention-report',
        ],
        (_req, res) => res.send(index),
      );
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      return route.continue({
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + ownerToken,
        },
      });
    });
    await page.goto(origin + '/');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.goto(
      origin + '/hub/workspace/' + scope.companyId + '/retention',
    );
    await page
      .getByLabel('Title', { exact: true })
      .fill('Browser synthetic task');
    await page.getByLabel('Due date', { exact: true }).fill('2027-04-01');
    await page.getByRole('button', { name: 'Save reminder' }).click();
    await expect(page.getByText('Browser synthetic task')).toBeVisible();
    const syntheticTask = page
      .locator('article')
      .filter({ hasText: 'Browser synthetic task' });
    await syntheticTask.getByRole('button', { name: 'Edit or snooze' }).click();
    await page.getByLabel('Due date', { exact: true }).fill('2027-04-02');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText(/2027-04-02/)).toBeVisible();
    await syntheticTask
      .getByRole('button', { name: 'Complete', exact: true })
      .click();
    await expect(page.getByText(/complete/).first()).toBeVisible();

    await page.goto(
      origin + '/hub/workspace/' + scope.companyId + '/callbacks',
    );
    await page.getByRole('button', { name: 'Spring 2026' }).click();
    await expect(
      page.getByRole('heading', { name: 'Spring 2026' }),
    ).toBeVisible();
    await page.getByText('Cards and recorded outcomes').click();
    await expect(page.getByText(/Round Synthetic.*review/)).toBeVisible();
    await page.getByRole('button', { name: 'All rounds' }).click();
    await page.getByLabel('Round name').fill('Browser empty round');
    await page.getByLabel('Completed from').fill('1990-01-01');
    await page.getByLabel('Through').fill('1990-12-31');
    await page
      .getByRole('button', { name: 'Start and freeze selection' })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Browser empty round' }),
    ).toBeVisible();
    const headers = { authorization: 'Bearer ' + ownerToken };
    const api = (path) => origin + '/api' + path;
    const entries = '/entries/postgres/companies/' + scope.companyId;
    const retention = '/retention/postgres/companies/' + scope.companyId;
    const created = await page.request.post(api(entries), {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      data: {
        variant: 'customer',
        form: {
          firstName: 'Browser',
          lastName: 'Conversion',
          address: 'Test Road',
          phone: '2025550147',
          email: 'browser-conversion@example.test',
          jobType: 'Browser conversion',
          jobValue: '100',
        },
        hedges: {},
      },
    });
    expect(created.status()).toBe(201);
    const client = await created.json();
    await admin.query(
      'UPDATE crm_entries.jobs SET execution=$3 WHERE company_id=$1 AND opportunity_id=$2',
      [
        scope.companyId,
        client.id,
        { status: 'completed', endedAt: '2025-06-10T12:00:00Z' },
      ],
    );
    const pref = await (
      await page.request.get(api(retention + '/clients/' + client.clientId), {
        headers,
      })
    ).json();
    expect(
      (
        await page.request.post(
          api(retention + '/clients/' + client.clientId),
          {
            headers,
            data: {
              requestId: randomUUID(),
              revision: 0,
              preferences: { ...pref.preferences, permission: 'granted' },
              reason: 'Synthetic consent',
            },
          },
        )
      ).status(),
    ).toBe(200);
    const round = randomUUID();
    expect(
      (
        await page.request.post(api(retention + '/rounds/' + round), {
          headers,
          data: {
            requestId: randomUUID(),
            name: 'Browser conversion round',
            from: '2025-01-01',
            to: '2025-12-31',
            service: 'Browser conversion',
          },
        })
      ).status(),
    ).toBe(200);
    const frozen = await (
      await page.request.get(api(retention + '/rounds/' + round), { headers })
    ).json();
    const preview = await (
      await page.request.get(
        api(
          retention +
            '/preview?from=2025-01-01&to=2025-12-31&service=Browser%20conversion',
        ),
        { headers },
      )
    ).json();
    expect(frozen.members, JSON.stringify(preview)).toHaveLength(1);
    await page.goto(
      origin + '/hub/workspace/' + scope.companyId + '/callbacks',
    );
    await page
      .getByRole('button', { name: 'Browser conversion round' })
      .click();
    try {
      await page
        .getByRole('button', { name: 'Link opportunity or book' })
        .click({ timeout: 5000 });
    } catch (error) {
      throw new Error(
        'Conversion page: ' + (await page.locator('body').innerText()),
        { cause: error },
      );
    }
    await page.getByLabel('Job value').fill('125');
    await page.getByLabel('Book now').check();
    await page.getByLabel('Start', { exact: true }).fill('2090-06-10T12:00');
    await page.getByLabel('End', { exact: true }).fill('2090-06-10T13:00');
    await page.getByLabel('Note', { exact: true }).fill('Synthetic booking');
    await page.getByLabel('Confirm work and outcome').check();
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(
      page.getByText(/No eligible unhandled cards remain/),
    ).toBeVisible();
    await page.getByText('Cards and recorded outcomes').click();
    await expect(
      page.getByRole('link', { name: 'View job · booked' }),
    ).toBeVisible();
    await page.goto(
      origin + '/hub/workspace/' + scope.companyId + '/retention',
    );
    await page.getByLabel('Task title').fill('Browser recurring task');
    await page.getByLabel('First due date').fill('2090-01-01');
    await page.getByLabel('Repeat', { exact: true }).selectOption('monthly');
    await page.getByRole('button', { name: 'Create tasks' }).click();
    const reminderList = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Reminder list', exact: true }),
    });
    const task = reminderList
      .locator('article')
      .filter({ hasText: 'Browser recurring task' })
      .filter({
        has: page.getByRole('button', { name: 'Complete', exact: true }),
      });
    await expect(task).toBeVisible();
    await task.getByRole('button', { name: 'Complete', exact: true }).click();
    await expect(
      reminderList
        .locator('article')
        .filter({ hasText: 'Browser recurring task' }),
    ).toHaveCount(2);
    await page
      .getByRole('button', { name: 'Edit future repeats' })
      .first()
      .click();
    await page.getByLabel('Allow future repeats').uncheck();
    await page.getByRole('button', { name: 'Save future repeats' }).click();
    await expect(
      page.getByText(/Browser recurring task · stopped/),
    ).toBeVisible();
    const bulkResponse = await page.request.post(api(entries), {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      data: {
        variant: 'customer',
        form: {
          firstName: 'Browser',
          lastName: 'Bulk',
          address: 'Test Road',
          phone: '2025550148',
          email: 'browser-bulk@example.test',
          jobType: 'Browser bulk',
          jobValue: '100',
        },
        hedges: {},
      },
    });
    expect(bulkResponse.status()).toBe(201);
    const bulkClient = await bulkResponse.json();
    await admin.query(
      'UPDATE crm_entries.jobs SET execution=$3 WHERE company_id=$1 AND opportunity_id=$2',
      [
        scope.companyId,
        bulkClient.id,
        { status: 'completed', endedAt: '2025-06-10T12:00:00Z' },
      ],
    );
    const bulkPref = await (
      await page.request.get(
        api(retention + '/clients/' + bulkClient.clientId),
        { headers },
      )
    ).json();
    expect(
      (
        await page.request.post(
          api(retention + '/clients/' + bulkClient.clientId),
          {
            headers,
            data: {
              requestId: randomUUID(),
              revision: 0,
              preferences: { ...bulkPref.preferences, permission: 'granted' },
              reason: 'Synthetic consent',
            },
          },
        )
      ).status(),
    ).toBe(200);
    const seriesSection = page.locator('section').filter({
      has: page.getByRole('heading', {
        name: 'Bulk and recurring reminders',
      }),
    });
    await seriesSection.getByLabel('Reminder type').selectOption('bulk');
    await seriesSection.getByLabel('Completed from').fill('2025-01-01');
    await seriesSection.getByLabel('Through').fill('2025-12-31');
    await seriesSection.getByLabel('Service (optional)').fill('Browser bulk');
    await seriesSection
      .getByRole('button', { name: 'Preview selection' })
      .click();
    await expect(
      seriesSection.getByText(/1 selected of 1 matching/),
    ).toBeVisible();
    await seriesSection.getByLabel('Task title').fill('Browser bulk task');
    await seriesSection.getByLabel('First due date').fill('2090-01-01');
    await seriesSection
      .getByLabel('Repeat', { exact: true })
      .selectOption('none');
    const bulkPath = api(retention + '/clients/' + bulkClient.clientId);
    const changePermission = async (permission, revision) => {
      const response = await page.request.post(bulkPath, {
        headers,
        data: {
          requestId: randomUUID(),
          revision,
          preferences: { ...bulkPref.preferences, permission },
          reason: 'Synthetic change while previewing',
        },
      });
      expect(response.status()).toBe(200);
    };
    await changePermission('denied', 1);
    const createTasks = seriesSection.getByRole('button', {
      name: 'Create tasks',
    });
    await createTasks.click();
    await expect(seriesSection.getByRole('alert')).toContainText(
      'preview the selection again',
    );
    await expect(createTasks).toBeDisabled();
    await expect(reminderList.getByText('Browser bulk task')).toHaveCount(0);
    await seriesSection
      .getByRole('button', { name: 'Preview selection' })
      .click();
    await expect(
      seriesSection.getByText(/0 selected of 1 matching/),
    ).toBeVisible();
    await changePermission('granted', 2);
    await seriesSection
      .getByRole('button', { name: 'Preview selection' })
      .click();
    await expect(
      seriesSection.getByText(/1 selected of 1 matching/),
    ).toBeVisible();
    await createTasks.click();
    await expect(reminderList.getByText('Browser bulk task')).toBeVisible();
    await require('./verify-callback-handoff.cjs').verifyCallbackHandoff({
      page,
      browser,
      origin,
      scope,
      headers,
      admin,
    });
    await page.goto(origin + '/hub/workspace/' + scope.companyId + '/home');
    await expect(
      page.getByRole('heading', { name: 'Company dashboard' }),
    ).toBeVisible();
    await page.getByRole('button', { name: /due today/ }).click();
    await expect(
      page.getByRole('heading', { name: 'Due today' }),
    ).toBeVisible();
    await page.getByRole('button', { name: /inactive clients/ }).click();
    await expect(
      page.getByRole('heading', { name: 'Inactive clients' }),
    ).toBeVisible();
    await page.getByText('Review settings', { exact: true }).click();
    await page.getByLabel('Enable inactivity reviews').uncheck();
    await page.getByRole('button', { name: 'Save review settings' }).click();
    await expect(
      page.getByText('Inactivity reviews are disabled.'),
    ).toBeVisible();
    await page.getByText('Review settings', { exact: true }).click();
    await page.getByLabel('Enable inactivity reviews').check();
    await page.getByLabel('Inactivity months').fill('6');
    await page.getByRole('button', { name: 'Save review settings' }).click();
    await expect(page.getByText(/Review after 6 months/)).toBeVisible();
    await page.getByRole('link', { name: 'Returning customer report' }).click();
    await expect(
      page.getByRole('heading', { name: 'Returning customer report' }),
    ).toBeVisible();
    await page.locator('input[name=priorFrom]').fill('1980-01-01');
    await page.locator('input[name=priorTo]').fill('1980-12-31');
    await page.locator('input[name=from]').fill('1981-01-01');
    await page.locator('input[name=to]').fill('1981-12-31');
    await page.getByLabel('Service (optional)').fill('Metrics synthetic');
    await page.getByRole('button', { name: 'Run report' }).click();
    await expect(page.getByText(/2 of 3 prior customers/)).toBeVisible();
    await expect(
      page.getByText(/1 clients? booked independently/),
    ).toBeVisible();
    const mobile = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 3,
    });
    await mobile.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      return route.continue({
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + ownerToken,
        },
      });
    });
    await mobile.goto(origin + '/');
    await mobile.getByRole('button', { name: 'Sign in', exact: true }).click();
    await mobile.goto(
      origin + '/hub/workspace/' + scope.companyId + '/retention',
    );
    await mobile
      .getByLabel('Title', { exact: true })
      .fill('Mobile recovery task');
    await mobile.getByLabel('Due date', { exact: true }).fill('2090-01-01');
    await mobile.getByRole('button', { name: 'Save reminder' }).click();
    const mobileTask = mobile
      .locator('article')
      .filter({ hasText: 'Mobile recovery task' });
    await expect(mobileTask).toBeVisible();
    await mobile.reload();
    await expect(mobileTask).toBeVisible();
    await mobileTask
      .getByRole('button', { name: 'Complete', exact: true })
      .click();
    await expect(mobileTask.getByText(/complete/)).toBeVisible();
    await mobile.goto(
      origin + '/hub/workspace/' + scope.companyId + '/callbacks',
    );
    await mobile.getByRole('button', { name: 'Spring 2026' }).click();
    await mobile.getByText('Cards and recorded outcomes').click();
    await expect(mobile.getByText(/Round Synthetic.*review/)).toBeVisible();
    await mobile.goto(origin + '/hub/workspace/' + scope.companyId + '/home');
    await mobile.getByRole('button', { name: /due today/ }).click();
    await expect(
      mobile.getByRole('heading', { name: 'Due today' }),
    ).toBeVisible();
    await mobile
      .getByRole('link', { name: 'Returning customer report' })
      .click();
    await expect(
      mobile.getByRole('heading', { name: 'Returning customer report' }),
    ).toBeVisible();
    await mobile.close();
  } finally {
    if (browser) await browser.close();
    if (app) await app.close();
    else await pool.end();
  }
}
module.exports = { verifyBrowserRetention };

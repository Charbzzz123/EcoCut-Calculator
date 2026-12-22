const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Pool } = require('pg');
const { chromium, expect } = require('@playwright/test');

const {
  setupAddressFixture,
  addressModule,
  verifyQuota,
} = require('./verify-browser-address.cjs');
async function startApi(fixture) {
  const {
    Test,
    PostgresEntriesModule,
    SYNTHETIC_POSTGRES_POOL,
    EntraTokenVerifier,
    databaseUrl,
    verifyAuthorization,
    scope,
  } = fixture;
  const pool = new Pool({ connectionString: databaseUrl.href });
  let app;
  try {
    const module = await Test.createTestingModule({
      imports: [
        fixture.PostgresCommunicationsModule,
        PostgresEntriesModule,
        require('../src/auth/auth.module.ts').AuthModule,
        require('../src/postgres/synthetic-postgres.module.ts')
          .SyntheticPostgresModule,
      ],
      controllers: [
        addressModule.controller,
        require('../src/employees/postgres-job-runs.controller.ts')
          .PostgresJobRunsController,
      ],
      providers: [
        ...addressModule.providers(fixture),
        require('../src/employees/postgres-job-runs.service.ts')
          .PostgresJobRunsService,
      ],
    })
      .overrideProvider(
        require('../src/calendar/company-calendar.service.ts')
          .CompanyCalendarService,
      )
      .useValue(Object.freeze({}))
      .overrideProvider(SYNTHETIC_POSTGRES_POOL)
      .useValue(pool)
      .overrideProvider(EntraTokenVerifier)
      .useValue({ verifyAuthorization })
      .compile();
    app = module.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    const root = join(__dirname, '../../dist/postgres-rehearsal/browser');
    const index = readFileSync(join(root, 'index.html'), 'utf8').replace(
      '</head>',
      '<meta name="ecogrand-company" content="' + scope.companyId + '"></head>',
    );
    app.useStaticAssets(root, { index: false });
    const router = app.getHttpAdapter().getInstance();
    router.get(
      [
        '/home',
        '/clients',
        '/jobs/start',
        '/employees/manage',
        '/rehearsal/bookings',
        '/communications/chats/postgres/' + scope.companyId,
        '/communications/broadcast/postgres/' + scope.companyId + '/held',
      ],
      (_req, res) => res.send(index),
    );
    await app.listen(0, '127.0.0.1');
    return app;
  } catch (error) {
    if (app) await app.close();
    else await pool.end();
    throw error;
  }
}

async function verifyBrowserBooking(fixture) {
  const { ownerToken, scope, admin, otherCompanyId } = fixture;
  const provider = await setupAddressFixture(fixture);
  const browser = await chromium.launch();
  let app;
  const unexpected = [];
  try {
    const open = async () => {
      app ??= await startApi(fixture);
      const origin = await app.getUrl();
      const page = await browser.newPage({ timezoneId: 'America/Toronto' });
      page.setDefaultTimeout(15000);
      page.on('pageerror', (error) => unexpected.push(error.name));
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/api/addresses/suggest') return route.continue();
        if (!url.pathname.startsWith('/api/')) return route.continue();
        if (
          ![
            'entries',
            'clients',
            'employees',
            'calendar',
            'communications',
          ].some((resource) =>
            url.pathname.startsWith(
              '/api/' + resource + '/postgres/companies/' + scope.companyId,
            ),
          )
        ) {
          unexpected.push(url.pathname);
          return route.abort();
        }
        return route.continue({
          headers: {
            ...route.request().headers(),
            authorization: 'Bearer ' + ownerToken,
          },
        });
      });
      page.on('response', (response) => {
        if (response.status() >= 400)
          console.warn(response.status(), new URL(response.url()).pathname);
      });
      await page.goto(origin + '/clients');
      return page;
    };
    const button = (page, name) => page.getByRole('button', { name });
    const find = async (page) => {
      await page
        .getByRole('searchbox', { name: 'Search clients' })
        .fill('Rehearsalwood');
      await button(page, /Robin Rehearsalwood/).click();
    };
    let page = await open();
    await page.getByRole('link', { name: /Add entry/i }).click();
    await button(page, /Warm Lead/i).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('First name').fill('Robin');
    await dialog.getByLabel('Last name').fill('Rehearsalwood');
    await verifyQuota(page, dialog, provider);
    await dialog.locator('app-address-autocomplete-field input').focus();
    await button(dialog, /Use this address as entered/).click();
    await dialog.getByLabel('Phone number').fill('5145550168');
    await dialog
      .getByLabel('Email (optional)')
      .fill('robin.rehearsal@example.test');
    await dialog.getByRole('radio', { name: 'Hedge Trimming' }).check();
    await dialog.getByLabel('Job value').fill('450');
    await dialog
      .getByLabel('Additional details (optional)')
      .fill('Front hedge');
    const created = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' && r.url().endsWith(scope.companyId),
    );
    await button(dialog, 'Save Warm Lead').click();
    const result = await created;
    assert.equal(result.status(), 201, await result.text());
    const { id, clientId } = await result.json();
    await expect(dialog).toBeHidden();
    await button(page, /^Clients/).click();
    await find(page);
    await button(page, 'Mark Hedge Trimming accepted').click();
    for (const [action, day] of [
      ['Schedule', '10'],
      ['Reschedule', '11'],
    ]) {
      await button(page, new RegExp('^' + action + ' Hedge Trimming')).click();
      const save = button(page, 'Save booking');
      await expect(save).toBeEnabled();
      await page.getByLabel('Booking start').fill('2099-07-' + day + 'T11:00');
      await page.getByLabel('Booking end').fill('2099-07-' + day + 'T12:00');
      if (action === 'Schedule') {
        await page.getByLabel('Booking end').fill('2099-07-10T10:00');
        await save.click();
        await expect(page.getByRole('alert')).toContainText('end after');
        await page.getByLabel('Booking end').fill('2099-07-10T12:00');
      }
      // A second operator loads the same revision before this tab moves it.
      let stale;
      if (action === 'Reschedule') {
        stale = await open();
        await find(stale);
        await button(stale, 'Reschedule Hedge Trimming').click();
        await expect(stale.getByLabel('Booking start')).toHaveValue(
          '2099-07-10T11:00',
        );
      }
      await save.click();
      await expect(save).toBeHidden();
      if (stale) {
        await stale.getByLabel('Booking start').fill('2099-07-10T10:00');
        await button(stale, 'Save booking').click();
        await expect(stale.getByRole('alert')).toContainText(
          'changed elsewhere',
        );
        await button(stale, 'Reload booking').click();
        await expect(stale.getByLabel('Booking start')).toHaveValue(
          '2099-07-11T11:00',
        );
        await stale.close();
      }
    }
    await expect(button(page, 'Reschedule Hedge Trimming')).toBeVisible();
    await page.close();
    await app.close();
    app = undefined;
    page = await open();
    await page.setViewportSize({ width: 390, height: 844 });
    await find(page);
    await button(page, 'Reschedule Hedge Trimming').click();
    await expect(page.getByLabel('Booking start')).toHaveValue(
      '2099-07-11T11:00',
    );
    await expect(page.getByLabel('Booking end')).toHaveValue(
      '2099-07-11T12:00',
    );
    const rows = await admin.query(
      'SELECT company_id, calendar, calendar_revision::text AS revision FROM crm_entries.jobs WHERE opportunity_id=$1 AND company_id IN ($2,$3)',
      [id, scope.companyId, otherCompanyId],
    );
    assert.deepEqual(rows.rows, [
      {
        company_id: scope.companyId,
        calendar: {
          start: '2099-07-11T15:00:00.000Z',
          end: '2099-07-11T16:00:00.000Z',
        },
        revision: '2',
      },
    ]);
    await page.keyboard.press('Escape');
    await expect(button(page, 'Save booking')).toBeHidden();
    assert.ok(clientId);
    await page.goto(new URL('/rehearsal/bookings', page.url()).href);
    await page.getByLabel('Test company ID').fill(scope.companyId);
    await page.getByLabel('From', { exact: true }).fill('2099-07-11');
    await page.getByLabel('Through').fill('2099-07-11');
    await button(page, 'Load bookings').click();
    await expect(
      page.getByRole('listitem').filter({ hasText: id }),
    ).toContainText('Jul 11, 2099, 15:00');
    await require('./verify-crew-restart.cjs').verifyCrewRestart({
      ...fixture,
      page,
      jobId: id,
      restart: async () => {
        await page.close();
        await app.close();
        app = undefined;
        page = await open();
        return page;
      },
    });
    await require('./verify-browser-communications.cjs').verifyBrowserCommunications(
      page,
      fixture,
    );
    assert.deepEqual(unexpected, []);
  } finally {
    await browser.close();
    if (app) await app.close();
  }
}
module.exports = { verifyBrowserBooking };

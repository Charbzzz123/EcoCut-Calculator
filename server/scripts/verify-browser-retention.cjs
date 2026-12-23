const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const { Pool } = require('pg');
const { chromium, expect } = require('@playwright/test');
async function verifyBrowserRetention({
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
    await page.getByLabel('Due date').fill('2027-04-01');
    await page.getByRole('button', { name: 'Save reminder' }).click();
    await expect(page.getByText('Browser synthetic task')).toBeVisible();
    await page.getByRole('button', { name: 'Edit or snooze' }).click();
    await page.getByLabel('Due date').fill('2027-04-02');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText(/2027-04-02/)).toBeVisible();
    await page.getByRole('button', { name: 'Complete', exact: true }).click();
    await expect(page.getByText(/complete/).first()).toBeVisible();

    await page.goto(
      origin + '/hub/workspace/' + scope.companyId + '/callbacks',
    );
    await page.getByRole('button', { name: 'Spring 2026' }).click();
    await expect(
      page.getByRole('heading', { name: 'Spring 2026' }),
    ).toBeVisible();
    await page.getByText('Cards and recorded outcomes').click();
    await expect(
      page.getByText(/Round Synthetic.*do-not-contact/),
    ).toBeVisible();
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
  } finally {
    if (browser) await browser.close();
    if (app) await app.close();
    else await pool.end();
  }
}
module.exports = { verifyBrowserRetention };

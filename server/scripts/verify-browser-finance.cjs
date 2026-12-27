const assert = require('node:assert/strict');
const { join } = require('node:path');
const { Pool } = require('pg');
const { chromium, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');

async function verifyBrowserFinance({
  Test,
  EntraTokenVerifier,
  SYNTHETIC_POSTGRES_POOL,
  verifyAuthorization,
  databaseUrl,
  ownerToken,
  scope,
  admin,
}) {
  const pool = new Pool({ connectionString: databaseUrl.href });
  const capture = async (page, name) => {
    const directory = process.env.ECOGRAND_FIN14_SCREENSHOTS;
    if (!directory) return;
    require('node:fs').mkdirSync(directory, { recursive: true });
    await page.screenshot({ path: join(directory, name + '.png'), fullPage: true });
  };
  let app, browser;
  try {
    const module = await Test.createTestingModule({
      imports: [
        require('../src/auth/auth.module').AuthModule,
        require('../src/postgres/synthetic-postgres.module')
          .SyntheticPostgresModule,
        require('../src/hub/company-hub.module').CompanyHubModule,
        require('../src/inventory/inventory.module').InventoryModule,
        require('../src/entries/postgres-entries.module').PostgresEntriesModule,
        require('../src/finance/finance-contracts.module')
          .FinanceContractsModule,
      ],
      controllers: [
        require('../src/employees/postgres-job-runs.controller')
          .PostgresJobRunsController,
      ],
      providers: [
        require('../src/employees/postgres-job-runs.service')
          .PostgresJobRunsService,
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
        ['/', '/hub', '/hub/callback', '/hub/workspace/:companyId/:section'],
        (_req, res) => res.send(index),
      );
    await app.listen(0, '127.0.0.1');
    const origin = await app.getUrl();
    browser = await chromium.launch();
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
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
    await page
      .locator('a[href="/hub/workspace/' + scope.companyId + '/clients"]')
      .click();
    await page.getByLabel('Search clients').fill('Filterproof');
    await page.getByLabel('Relationship',{exact:true}).selectOption('customer');
    await page.getByLabel('To schedule').check();
    await page.getByLabel('Service or job type').fill('mowing');
    await page.getByRole('button',{name:'Apply filters'}).click();
    await expect(page.getByText('1 matching clients')).toBeVisible();
    await expect(page.getByText(/FilterCustomer Filterproof/)).toBeVisible();
    await expect(page.getByText(/FilterLead Filterproof/)).toHaveCount(0);
    await page.getByRole('button',{name:'Clear filters'}).click();
    await page.getByRole('link', { name: 'Finance' }).click();
    await page.getByRole('button', { name: 'Synthetic trim' }).click();
    await expect(
      page.getByText('Outstanding', { exact: false }).first(),
    ).toBeVisible();
    await capture(page, 'desktop-contract');
    await page
      .getByLabel('Account', { exact: true })
      .selectOption({ label: 'Bank' });
    await page.getByLabel('Amount (CAD)', { exact: true }).fill('100.00');
    await page.getByLabel('Effective date').fill('2026-03-03');
    await page.getByRole('button', { name: 'Record change' }).click();
    await expect(page.getByRole('status')).toContainText('Change recorded');
    await page.getByLabel('From', { exact: true }).fill('2026-03-01');
    await page.getByLabel('To', { exact: true }).fill('2026-03-31');
    await page.getByRole('button', { name: 'Show activity' }).click();
    await expect(page.getByText(/Net cash movement/)).toBeVisible();
    const result = await admin.query(
      `SELECT count(*)::int AS n FROM crm_finance.changes
      WHERE company_id=$1 AND effective_on='2026-03-03' AND kind='payment'`,
      [scope.companyId],
    );
    assert.equal(result.rows[0].n, 1);
    await page.getByRole('link', { name: 'Inventory', exact: true }).click();
    await page.getByRole('button', { name: 'Add category' }).click();
    await page.getByLabel('Category name').fill('Trailers');
    await page.getByRole('button', { name: 'Save category' }).click();
    await expect(page.getByText('Category saved.')).toBeVisible();
    await page.getByRole('button', { name: 'Add equipment' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Browser trailer');
    const employee = (
      await admin.query(
        "SELECT id FROM crm_crew.roster WHERE company_id=$1 AND status='active' ORDER BY id LIMIT 1",
        [scope.companyId],
      )
    ).rows[0];
    assert.ok(employee);
    await page.getByText('Advanced', { exact: true }).click();
    await page.getByLabel('Assigned employee').selectOption(employee.id);
    await page.getByRole('button', { name: 'Save equipment' }).click();
    await expect(page.getByText('Equipment saved.')).toBeVisible();
    await page.getByRole('button', { name: 'Edit equipment' }).click();
    await page.getByLabel('Equipment status').selectOption('sold');
    await page.getByLabel('Reason for status change').fill('Sold locally');
    await page.getByRole('button', { name: 'Save equipment' }).click();
    await page.getByLabel('Filter status').selectOption('');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByText(/Browser trailer/)).toBeVisible();
    await page
      .getByRole('listitem')
      .filter({ hasText: 'Browser trailer' })
      .getByRole('button', { name: 'History', exact: true })
      .click();
    await expect(page.getByText(/Sold locally/)).toBeVisible();
    const inventory = await admin.query(
      "SELECT status,employee_id FROM crm_inventory.items WHERE company_id=$1 AND name='Browser trailer'",
      [scope.companyId],
    );
    assert.deepEqual(inventory.rows, [
      { status: 'sold', employee_id: employee.id },
    ]);
    await page.getByRole('link', { name: 'Back to job finance', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Contract details' })).toContainText('Synthetic trim');
    await page
      .getByRole('link', { name: 'Supplier bills and expenses' })
      .click();
    await page.getByLabel('Category name').fill('Browser supplies');
    await page.getByRole('button', { name: 'Add category' }).click();
    await expect(page.getByRole('status')).toContainText('Saved');
    await page
      .getByLabel('Category', { exact: true })
      .selectOption({ label: 'Browser supplies' });
    await page
      .getByLabel('Supplier', { exact: true })
      .fill('Synthetic supplier');
    await page.getByLabel('Description').fill('Parts');
    await page.getByLabel('Amount in CAD').fill('40.00');
    await page.getByRole('button', { name: 'Save bill or expense' }).click();
    await expect(page.getByText('Synthetic supplier · Parts')).toBeVisible();
    await page
      .getByRole('listitem')
      .filter({ hasText: 'Synthetic supplier' })
      .getByRole('button', { name: 'Payments and history' })
      .click();
    await page.getByLabel('Payment amount in CAD').fill('15.00');
    await page
      .getByLabel('Account', { exact: true })
      .selectOption({ label: 'Bank' });
    await page.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByText(/Remaining.*25.00/).first()).toBeVisible();
    await capture(page, 'desktop-bills');
    await page.getByRole('link', { name: 'Finance', exact: true }).click();
    await page.getByRole('link', { name: 'Daily cash and accounts' }).click();
    await expect(
      page.getByRole('heading', { name: 'Daily cash and accounts' }),
    ).toBeVisible();
    await page.evaluate(async (company) => {
      const response = await fetch(
        '/api/finance/postgres/companies/' + company + '/accounts',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: crypto.randomUUID(),
            name: 'Browser cash drawer',
            kind: 'cash',
            openingCents: 2000,
            openingOn: '2026-01-01',
          }),
        },
      );
      if (!response.ok) throw Error('Cash fixture failed');
    }, scope.companyId);
    await page.getByRole('button', { name: 'Show day' }).click();
    await expect(page.getByText(/Browser cash drawer · cash/)).toBeVisible();
    await page
      .getByLabel('Cash account')
      .selectOption({ label: 'Browser cash drawer' });
    await page.getByLabel('Counted CAD').fill('19.00');
    await page.getByLabel('Variance explanation').fill('Count shortage');
    await page
      .getByRole('button', { name: 'Save count and adjustment' })
      .click();
    await expect(page.getByRole('status')).toContainText('Saved');
    await expect(page.getByText(/Count shortage/).first()).toBeVisible();
    await page.getByRole('link', { name: 'Finance', exact: true }).click();
    await page.getByRole('link', { name: 'Inventory', exact: true }).click();
    await page.getByRole('button', { name: 'Add equipment' }).click();
    await page
      .getByLabel('Name', { exact: true })
      .fill('Browser service mower');
    await page.getByRole('button', { name: 'Save equipment' }).click();
    await expect(page.getByText(/Browser service mower/)).toBeVisible();
    await page
      .getByRole('listitem')
      .filter({ hasText: 'Browser service mower' })
      .getByRole('link', { name: 'Service and costs' })
      .click();
    await page
      .getByLabel('Description', { exact: true })
      .fill('Browser warranty service');
    await page.getByRole('button', { name: 'Save work' }).click();
    await expect(page.getByRole('status')).toContainText('Saved');
    await expect(page.getByText(/Browser warranty service/)).toBeVisible();
    await page.getByRole('link', { name: 'Inventory', exact: true }).click();
    await page.getByRole('button', { name: 'Add equipment' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Browser stock fuel');
    await page.getByLabel('Tracking', { exact: true }).selectOption('quantity');
    await page.getByRole('button', { name: 'Save equipment' }).click();
    await expect(page.getByText(/Browser stock fuel/)).toBeVisible();
    await page.getByRole('link', { name: 'Stock movements' }).click();
    await page.getByRole('listitem').filter({hasText:'Browser stock fuel'}).getByRole('button', {name:'Open stock'}).click();
    await page.getByLabel('Unit', {exact:true}).fill('litres');
    await page.getByLabel('Low stock level').fill('2');
    await page.getByRole('button', {name:'Set up stock'}).click();
    await expect(page.getByRole('status')).toContainText('Stock saved');
    await page.getByLabel('Quantity (litres)').fill('10.5');
    await page.getByLabel('Reason', {exact:true}).fill('Opening browser count');
    await page.getByRole('button', {name:'Save movement'}).click();
    await expect(page.getByRole('status')).toContainText('Stock saved');
    await page.getByLabel('Movement', {exact:true}).selectOption('use');
    await page.getByLabel('Quantity (litres)').fill('9');
    await page.getByLabel('Reason', {exact:true}).fill('Browser issue');
    await page.getByRole('button', {name:'Save movement'}).click();
    await expect(page.getByText('Low stock')).toBeVisible();
    await expect(page.getByText(/Browser issue/)).toBeVisible();
    await page.reload();
    await expect(page.getByText('Low stock')).toBeVisible();
    assert.deepEqual(errors, []);
    await page.close();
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
        headers: { ...route.request().headers(), authorization: 'Bearer ' + ownerToken },
      });
    });
    await mobile.goto(origin + '/');
    await mobile.getByRole('button', { name: 'Sign in', exact: true }).click();
    await mobile.locator('a[href="/hub/workspace/' + scope.companyId + '/clients"]').click();
    await mobile.getByRole('link', { name: 'Finance', exact: true }).click();
    await mobile.getByRole('link', { name: 'Daily cash and accounts' }).click();
    await expect(mobile.getByRole('heading', { name: 'Daily cash and accounts' })).toBeVisible();
    await mobile.getByRole('button', { name: 'Show day' }).click();
    await expect(mobile.getByText(/Browser cash drawer · cash/)).toBeVisible();
    await capture(mobile, 'mobile-cash');
    await mobile.getByRole('link', { name: 'Finance', exact: true }).click();
    await mobile.getByRole('link', { name: 'Supplier bills and expenses' }).click();
    await expect(mobile.getByText(/Remaining.*25.00/).first()).toBeVisible();
    await capture(mobile, 'mobile-bills');
    await mobile.getByRole('link', { name: 'Finance', exact: true }).click();
    await mobile.getByRole('link', { name: 'Inventory', exact: true }).click();
    await mobile.getByRole('button', { name: 'Add category' }).click();
    await expect(mobile.getByLabel('Category name')).toBeVisible();
    await capture(mobile, 'mobile-inventory');
    await mobile.close();
  } finally {
    if (browser) await browser.close();
    if (app) await app.close();
    else await pool.end();
  }
}
module.exports = { verifyBrowserFinance };

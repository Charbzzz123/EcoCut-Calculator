const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

// Continue on the completed dispatch job with the same owner and company.
async function verifyJobFinance(
  page,
  read,
  companyId,
  jobId,
  ownerToken,
  otherCompanyId,
) {
  const finance = 'finance/postgres/companies/' + companyId;
  const inventory = 'inventory/postgres/companies/' + companyId;
  const dashboard = 'dashboard/postgres/companies/' + companyId;
  const job = await read(finance + '/job?id=' + encodeURIComponent(jobId));
  const contract = page.getByRole('region', { name: 'Contract details' });
  const field = (name) => page.getByLabel(name, { exact: true });
  const link = (name) => page.getByRole('link', { name, exact: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const row = (hasText) => page.getByRole('listitem').filter({ hasText });
  const save = async (name) => {
    const pending = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        r.url().includes('/companies/' + companyId + '/'),
      { timeout: 8000 },
    );
    await button(name).click({ timeout: 7000 });
    const response = await pending;
    assert.ok(response.ok(), name + ' returned ' + response.status());
    return response.request().postDataJSON();
  };
  async function balance(outstanding, changes) {
    const current = await read(finance + '/contracts/' + job.contractId);
    assert.equal(current.jobId, jobId);
    assert.equal(current.balance.outstandingCents, outstanding);
    assert.equal(current.history.length, changes);
    await expect(
      contract.locator('div').filter({ hasText: 'Outstanding' }),
    ).toContainText((outstanding / 100).toFixed(2));
  }
  async function fits() {
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
      'Overflow at ' + page.url(),
    );
  }
  await balance(45000, 0);
  await page.getByText('Add account', { exact: true }).click();
  for (const [kind, name] of [
    ['cash', 'Job drawer'],
    ['bank', 'Job bank'],
  ]) {
    await field('Account name').fill(name);
    await field('Account type').selectOption(kind);
    await save('Save account');
    await expect(row(name + ' · ' + kind)).toBeVisible();
  }
  await link('Split payment').click();
  const day = await field('Review date').inputValue();
  async function cash(drawer, bank) {
    const report = await read(finance + '/cash?on=' + day);
    for (const [name, expected] of [
      ['Job drawer', drawer],
      ['Job bank', bank],
    ]) {
      assert.equal(
        Number(report.accounts.find((a) => a.name === name).balanceCents),
        expected,
      );
    }
    return report.totals;
  }
  const initial = await cash(0, 0);
  await expect(field('Contract')).toHaveValue(job.contractId);
  await expect(field('Contract')).toBeDisabled();
  await button('Add tender').click();
  await button('Remove tender 3').click();
  for (const [index, name, amount] of [
    [1, 'Job drawer', '100'],
    [2, 'Job bank', '350.01'],
  ]) {
    const group = page.getByRole('group', { name: 'Tender ' + index });
    await group.locator('select').first().selectOption({ label: name });
    await group.getByLabel('CAD').fill(amount);
  }
  await expect(button('Record split payment')).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText('exceeds');
  await page
    .getByRole('group', { name: 'Tender 2' })
    .getByLabel('CAD')
    .fill('50');
  await fits();
  const split = await save('Record split payment');
  await expect(
    page.getByText(/Outstanding .*300.00 · Split total/),
  ).toBeVisible();
  const replay = await page.evaluate(
    async ({ finance, split }) =>
      (
        await fetch('/api/' + finance + '/cash/commands', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(split),
        })
      ).status,
    { finance, split },
  );
  assert.equal(replay, 201);
  await cash(10000, 5000);
  await link('Back to job finance').click();
  await balance(30000, 2);
  await field('Amount (CAD)').fill('10');
  await field('Account').selectOption({ label: 'Job bank' });
  await field('Reason or note').fill('Duplicate entry');
  const changePath = finance + '/contracts/' + job.contractId + '/changes';
  // Simulate a lost connection before the server sees the POST.
  await page.route('**/api/' + changePath, (route) => route.abort('failed'), {
    times: 1,
  });
  const originalRequest = page.waitForRequest((request) =>
    request.url().endsWith('/api/' + changePath),
  );
  await button('Record change').click();
  const duplicate = (await originalRequest).postDataJSON();
  await expect(
    page.getByRole('heading', { name: 'Check the last change' }),
  ).toBeFocused();
  await balance(30000, 2);
  await button('Check saved history').press('Enter');
  await expect(page.getByRole('alert')).toContainText(
    'not in the current history',
  );

  // This time the database commits but Chromium loses the response.
  let committed;
  const { promise: release, resolve: loseResponse } = Promise.withResolvers();
  await page.route(
    '**/api/' + changePath,
    async (route) => {
      const response = await route.fetch({
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + ownerToken,
        },
      });
      committed = response.status();
      await release;
      await route.abort('failed');
    },
    { times: 1 },
  );
  const retryRequest = page.waitForRequest((request) =>
    request.url().endsWith('/api/' + changePath),
  );
  await button('Retry original change').press('Enter');
  assert.deepEqual((await retryRequest).postDataJSON(), duplicate);
  try {
    await expect.poll(() => committed).toBe(201);
    await expect(
      page.getByRole('status').filter({ hasText: 'Saving this change' }),
    ).toBeVisible();
    await link('Company hub').click();
    await page
      .locator('a[href="/hub/workspace/' + otherCompanyId + '/clients"]')
      .click();
    await link('Finance').click();
    await expect(
      page.getByRole('heading', { name: 'Accepted jobs' }),
    ).toBeVisible();
    assert.ok(new URL(page.url()).pathname.includes(otherCompanyId));
    loseResponse();
    await expect(
      page.getByRole('region', { name: 'Confirm the saved change' }),
    ).toHaveCount(0);
    await expect(
      page.getByText('Duplicate entry', { exact: true }),
    ).toHaveCount(0);
    await page.goBack();
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname.includes(companyId) &&
        url.searchParams.get('job') === jobId,
    );
    await expect(page.getByRole('alert')).toContainText(
      'We could not confirm this change',
    );
  } finally {
    loseResponse();
  }
  const statuses = await page.evaluate(
    async ({ changePath, duplicate }) => {
      const post = (body) =>
        fetch('/api/' + changePath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      return [
        (await post(duplicate)).status,
        (await post({ ...duplicate, cents: 1100 })).status,
      ];
    },
    { changePath, duplicate },
  );
  assert.deepEqual(statuses, [201, 409]);
  await button('Check saved history').press('Enter');
  await expect(
    page.getByRole('status').filter({ hasText: 'already recorded' }),
  ).toBeVisible();
  await expect(button('Retry original change')).toHaveCount(0);
  await balance(29000, 3);
  await page.reload();
  await balance(29000, 3);
  await button('Review payment history').press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Payment and contract history' }),
  ).toBeFocused();
  const history = page.getByRole('list', {
    name: 'Payment and contract history',
  });
  const payment = history
    .getByRole('listitem')
    .filter({ hasText: 'Duplicate entry' });
  await expect(payment).toContainText('Job bank');
  await expect(payment).toContainText('10.00');
  await field('Action').selectOption('reverse');
  await expect(
    field('Original entry').locator('option', { hasText: 'Duplicate entry' }),
  ).toHaveAttribute('value', duplicate.id);
  await field('Original entry').selectOption(duplicate.id);
  await field('Reason or note').fill('Removed duplicate payment');
  const reversal = await save('Record change');
  assert.equal(reversal.targetId, duplicate.id);
  await balance(30000, 4);
  await cash(10000, 5000);
  const corrected = history
    .getByRole('listitem')
    .filter({ hasText: 'Removed duplicate payment' });
  await expect(corrected).toContainText(
    /Original payment.*10.00.*Job bank.*Duplicate entry/,
  );

  await field('Action').selectOption('refund');
  await expect(
    field('Original entry').locator('option', { hasText: 'Duplicate entry' }),
  ).toHaveCount(0);
  await field('Amount (CAD)').fill('25');
  await field('Account').selectOption({ label: 'Job drawer' });
  const original = field('Original entry').getByText(/Job drawer/);
  await expect(original).toHaveCount(1);
  await field('Original entry').selectOption(
    await original.getAttribute('value'),
  );
  await field('Reason or note').fill('Returned deposit');
  await save('Record change');
  await balance(32500, 5);
  await cash(7500, 5000);
  await link('Add job bill').click();
  await expect(page.getByText(/Job · .*Mapleproof/)).toBeVisible();
  await field('Category name').fill('Job supplies');
  await save('Add category');
  await field('Category').selectOption({ label: 'Job supplies' });
  await field('Supplier').fill('Mapleproof supplier');
  await field('Description').fill('Mulch bags');
  await field('Amount in CAD').fill('40');
  await fits();
  const expenseRegister = '**/api/' + finance + '/expenses';
  const expenseCommand = expenseRegister + '/commands';
  const billAttempts = [];
  await page.route(expenseCommand, (route) => {
    billAttempts.push(route.request().postDataJSON());
    return billAttempts.length === 1 ? route.abort('failed') : route.fallback();
  });
  await button('Save bill or expense').click();
  await expect(page.getByRole('alert')).toContainText(
    'Could not confirm the expense save',
  );
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(button('Save bill or expense')).toBeDisabled();
  await button('Check expense register').click();
  await expect(page.getByRole('alert')).toContainText(
    'Original save is not visible',
  );
  assert.ok(
    !(await read(finance + '/expenses')).bills.some(
      (b) => b.id === billAttempts[0].id,
    ),
  );
  await page.route(expenseRegister, (route) => route.fulfill({ status: 503 }), {
    times: 1,
  });
  await save('Retry original save');
  await expect(page.getByRole('alert')).toContainText(
    'Saved, but the expense register could not refresh',
  );
  await expect(button('Save bill or expense')).toBeDisabled();
  await button('Reload expense register').click();
  assert.equal(billAttempts.length, 2);
  assert.deepEqual(billAttempts[1], billAttempts[0]);
  await page.unroute(expenseCommand);
  const bill = row('Mapleproof supplier');
  await expect(bill).toContainText('Remaining $40.00');
  await bill.getByRole('button', { name: 'Payments and history' }).click();
  await field('Payment amount in CAD').fill('15');
  await field('Account').selectOption({ label: 'Job bank' });
  let paymentRequest;
  await page.route(
    expenseCommand,
    async (route) => {
      paymentRequest = route.request().postDataJSON();
      const reply = await route.fetch({
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + ownerToken,
        },
      });
      assert.equal(reply.status(), 201);
      await route.abort('failed');
    },
    { times: 1 },
  );
  await button('Record payment').click();
  await expect(page.getByRole('alert')).toContainText(
    'Could not confirm the expense save',
  );
  await expect(bill).toContainText('Remaining $40.00');
  await expect(button('Record payment')).toBeDisabled();
  await button('Check expense register').click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Original save found in the register' }),
  ).toBeVisible();
  await expect(bill).toContainText('Remaining $25.00');
  const bills = (await read(finance + '/expenses')).bills.filter(
    (b) => b.jobId === jobId,
  );
  assert.equal(bills.length, 1);
  assert.equal(bills[0].id, billAttempts[0].id);
  assert.deepEqual(
    bills[0].history.map(({ id }) => id),
    [paymentRequest.id],
  );
  assert.equal(Number(bills[0].remainingCents), 2500);
  await bill.getByRole('link', { name: 'View job finance' }).click();
  await balance(32500, 5);
  await link('Daily cash and accounts').click();
  await page.locator('[name=from]').selectOption({ label: 'Job drawer' });
  await page.locator('[name=to]').selectOption({ label: 'Job bank' });
  await field('Amount in CAD').fill('20');
  await field('Reason').fill('Bank drop');
  await save('Record movement');
  const totals = await cash(5500, 5500);
  assert.equal(Number(totals.receipts) - Number(initial.receipts), 12500);
  assert.equal(Number(totals.spending) - Number(initial.spending), 1500);
  await page
    .locator('[name=countAccount]')
    .selectOption({ label: 'Job drawer' });
  await field('Counted CAD').fill('50');
  await field('Variance explanation').fill('Short by five');
  await save('Save count and adjustment');
  await page.reload();
  await expect(
    row(/Job drawer .*Expected .*55.00 .*Counted .*50.00/),
  ).toBeVisible();
  assert.deepEqual(await cash(5000, 5500), totals);
  await link('Finance').click();
  await link('Inventory').click();
  await button('Add equipment').click();
  await field('Name').fill('Maple mulch');
  await field('Tracking').selectOption('quantity');
  await save('Save equipment');
  await expect(row('Maple mulch')).toBeVisible();
  const low = (await read(dashboard)).lowStock;
  await link('Stock movements').click();
  const item = row('Maple mulch');
  await item.getByRole('button', { name: 'Open stock' }).click();
  await field('Unit').fill('bags');
  await field('Low stock level').fill('3');
  await save('Set up stock');
  async function movement(quantity, reason) {
    await field('Quantity (bags)').fill(quantity);
    await field('Reason').fill(reason);
    await save('Save movement');
  }
  async function stock(expected, delta) {
    await expect(item).toContainText(expected + ' bags');
    assert.equal((await read(dashboard)).lowStock, low + delta);
    const register = await read(inventory + '/stock');
    const product = register.items.find((i) => i.name === 'Maple mulch');
    assert.equal(Number(product.balance), 1000 * expected);
    return register.movements.filter((m) => m.itemId === product.id);
  }
  await movement('5', 'Opening count');
  await stock(5, 0);
  await link('Inventory').click();
  await link('Finance').click();
  await field('Find a job across seasons').fill('Mapleproof');
  await button('Search').click();
  await button(job.label).click();
  await balance(32500, 5);
  await link('Use job stock').click();
  await link('Inventory').press('Enter');
  await expect(page).toHaveURL(new RegExp('/inventory\\?job=' + jobId));
  await link('Service reminders').press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Service reminders' }),
  ).toBeVisible();
  await link('Inventory').press('Enter');
  await expect(page).toHaveURL(new RegExp('/inventory\\?job=' + jobId));
  await row('Maple mulch')
    .getByRole('link', { name: 'Service and costs' })
    .press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Service and cost history' }),
  ).toBeVisible();
  await link('Inventory').press('Enter');
  await link('Back to job finance').press('Enter');
  await balance(32500, 5);
  await link('Use job stock').click();
  await item.getByRole('button', { name: 'Open stock' }).click();
  await expect(
    page.getByRole('heading', { name: 'Maple mulch', exact: true }),
  ).toBeFocused();
  await expect(field('Date')).toHaveValue(day);
  await expect(field('Job')).toHaveValue(jobId);
  await expect(field('Job')).toBeDisabled();
  await expect(field('Movement')).toHaveValue('use');
  await fits();
  const stockCommand = '**/api/' + inventory + '/stock/*/commands';
  const attempts = [];
  await page.route(stockCommand, (route) => {
    const command = route.request().postDataJSON();
    attempts.push(command);
    if (attempts.length === 1) return route.abort('failed');
    return route.fallback();
  });
  await field('Quantity (bags)').fill('3');
  await field('Reason').fill('Mulch for beds');
  await button('Save movement').click();
  await expect(page.getByRole('alert')).toContainText(
    'Could not confirm the stock save',
  );
  await expect(page.getByRole('alert')).toBeFocused();
  await button('Check movement history').click();
  await expect(page.getByRole('alert')).toContainText(
    'Movement is not visible',
  );
  assert.equal((await stock(5, 0)).length, 1);
  await expect(button('Save movement')).toBeDisabled();
  // The exact retry commits successfully even when refreshing balances fails.
  await page.route(
    '**/api/' + inventory + '/stock',
    (route) => route.fulfill({ status: 503, body: 'Unavailable' }),
    { times: 1 },
  );
  await button('Retry original save').click();
  await expect(page.getByRole('alert')).toContainText('Saved, but balances');
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[1], attempts[0]);
  await expect(button('Save movement')).toHaveCount(0);
  await button('Reload').click();
  await page.unroute(stockCommand);
  const issued = await stock(2, 1);
  assert.deepEqual(
    issued.map((m) => m.jobId),
    [null, jobId],
  );
  await expect(item).toContainText('Low stock');
  await field('Movement').selectOption('return');
  const target = page.locator('[name=target]');
  await expect(target).toContainText('Mapleproof');
  await target.selectOption(issued[1].id);
  let savedReturn;
  await page.route(
    stockCommand,
    async (route) => {
      savedReturn = route.request().postDataJSON();
      const response = await route.fetch({
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + ownerToken,
        },
      });
      assert.equal(response.status(), 201, await response.text());
      await route.abort('failed');
    },
    { times: 1 },
  );
  await field('Quantity (bags)').fill('2');
  await field('Reason').fill('Unopened bags');
  await button('Save movement').click();
  await expect(page.getByRole('alert')).toContainText(
    'Could not confirm the stock save',
  );
  const committedReturn = await read(inventory + '/stock');
  assert.equal(
    committedReturn.movements.filter((m) => m.id === savedReturn.id).length,
    1,
  );
  assert.equal(
    Number(committedReturn.items.find((i) => i.name === 'Maple mulch').balance),
    4000,
  );
  await expect(
    page.getByText('Last loaded balance · 2 bags', { exact: true }),
  ).toBeVisible();
  await expect(item).toContainText('2 bags');
  await button('Check movement history').click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Movement found in history' }),
  ).toBeVisible();
  const returned = await stock(4, 0);
  await expect(row('Unopened bags')).toContainText(
    'Original use · ' + day + ' · Mulch for beds',
  );
  assert.equal(returned.length, 3);
  assert.equal(returned[2].id, savedReturn.id);
  assert.equal(returned[2].jobId, jobId);
  assert.equal(returned[2].targetId, issued[1].id);
  await expect(item).not.toContainText('Low stock');
  await field('Movement').selectOption('reversal');
  await expect(target).not.toContainText('Mulch for beds');
  await expect(target).toContainText('Unopened bags');
  await link('Back to job finance').click();
  await balance(32500, 5);
  await fits();
  await link('Open this job in Jobs').press('Enter');
  await expect(page).toHaveURL(new RegExp('/jobs\\?job=' + jobId));
  const jobs = page
    .getByRole('list', { name: 'Workspace records' })
    .getByRole('listitem');
  await expect(jobs).toHaveCount(1);
  await expect(jobs.first()).toContainText('Mapleproof');
  await expect(jobs.first()).toContainText('12 Synthetic Lane');
  await fits();
}
module.exports = { verifyJobFinance };

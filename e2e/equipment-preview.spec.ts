import { expect, test } from '@playwright/test';

test('Equipment demo keeps a single maintenance expense and reflects later credits', async ({
  page,
}) => {
  await page.goto('/finances/expenses');
  const expense = page.getByRole('region', { name: 'Record a paid expense' });
  await expense.getByLabel('Description').fill('Blade replacement');
  await expense.getByLabel('Amount (CAD)').fill('80.00');
  await expense.getByLabel('Date paid').fill('2026-11-20');
  await expense
    .getByRole('combobox', { name: 'Category', exact: true })
    .selectOption('maintenance');
  await expense.getByRole('button', { name: 'Save expense' }).click();
  await page.getByRole('link', { name: 'Back to Finance' }).click();
  await page.getByRole('link', { name: 'Open Equipment demo' }).click();
  await page.getByRole('button', { name: 'Details for Hedge trimmer' }).click();
  const detail = page.getByRole('region', { name: 'Hedge trimmer details' });
  await detail.getByLabel('Service date').fill('2026-11-20');
  await detail.getByLabel('Work performed').fill('Fitted replacement blades');
  const linked = detail.getByRole('combobox', { name: 'Link a maintenance expense' });
  const blade = linked.getByRole('option', { name: /Blade replacement/ });
  await linked.selectOption({ label: await blade.innerText() });
  await detail.getByRole('button', { name: 'Log maintenance' }).click();
  await expect(detail.getByText('Fitted replacement blades')).toBeVisible();
  await expect(detail.getByText('$300.00', { exact: true })).toBeVisible();
  await expect(blade).toHaveCount(0);

  await detail.getByRole('link', { name: 'Open Expenses to record a maintenance cost' }).click();
  const totals = page.locator('dl[aria-label="Cash activity in CAD"]');
  await expect(totals.getByRole('definition').last()).toHaveText('$300.00');
  await page.getByRole('button', { name: 'Activity for Blade replacement' }).click();
  const activity = page.getByRole('region', { name: 'Details for Blade replacement' });
  await activity.getByLabel('Credit amount (CAD)').fill('20');
  await activity.getByLabel('Activity date').fill('2026-11-21');
  await activity.getByLabel('Reason or reference').fill('Returned spare blade');
  await activity.getByRole('button', { name: 'Save activity' }).click();
  await expect(totals.getByRole('definition').last()).toHaveText('$280.00');
  await page.getByRole('link', { name: 'Back to Finance' }).click();
  await page.getByRole('link', { name: 'Open Equipment demo' }).click();
  await page.getByRole('button', { name: 'Details for Hedge trimmer' }).click();
  await expect(detail.getByText('$280.00', { exact: true })).toBeVisible();
});

test('Equipment demo preserves status history and separates sale payments from the agreed price', async ({
  page,
}) => {
  await page.goto('/finances/equipment');
  await page.getByRole('button', { name: 'Details for Hedge trimmer' }).click();
  const detail = page.getByRole('region', { name: 'Hedge trimmer details' });
  const status = detail.getByRole('combobox', { name: 'New status' });
  const reason = detail.getByLabel('Reason or sale reference');
  const save = detail.getByRole('button', { name: 'Save status' });
  await status.selectOption('Out of service');
  await detail.getByLabel('Status date').fill('2026-11-20');
  await reason.fill('Switch failed');
  await save.click();
  await expect(detail.getByText('Switch failed')).toBeVisible();
  await status.selectOption('Retired');
  await detail.getByLabel('Status date').fill('2026-11-21');
  await reason.fill('Retired from use');
  await save.click();
  await expect(detail.getByRole('button', { name: 'Log maintenance' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Filter by status' }).selectOption('working');
  await expect(page.getByRole('heading', { name: 'Hedge trimmer' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Filter by status' }).selectOption('all');
  await status.selectOption('Sold');
  await detail.getByLabel('Status date').fill('2026-11-22');
  await reason.fill('Sale to sample buyer');
  await detail.getByLabel('Agreed sale price (CAD)').fill('150.00');
  await save.click();
  await expect(detail.getByText('No sale payments recorded.')).toBeVisible();
  await expect(detail.getByText('$150.00', { exact: true })).toBeVisible();
  await detail.getByLabel('Payment date').fill('2026-11-25');
  await detail.getByLabel('Payment amount (CAD)').fill('150.01');
  await detail.getByLabel('Payment reference').fill('SALE-1');
  const pay = detail.getByRole('button', { name: 'Record sale payment' });
  await pay.click();
  await expect(detail.getByRole('alert')).toContainText('sale balance');
  await detail.getByLabel('Payment amount (CAD)').fill('60.00');
  await pay.click();
  await expect(detail.getByText('$90.00', { exact: true })).toBeVisible();
  await expect(status).toHaveCount(0);
  await detail.getByLabel('Payment date').fill('2026-11-26');
  await detail.getByLabel('Payment amount (CAD)').fill('90.00');
  await detail.getByLabel('Payment reference').fill('SALE-2');
  await pay.click();
  await expect(pay).toHaveCount(0);
  await expect(detail.getByText('Sale to sample buyer', { exact: false })).toBeVisible();
  await expect(detail.getByText('Sharpened blades', { exact: false })).toBeVisible();
  await page.getByRole('combobox', { name: 'Sample company' }).selectOption('ecoair');
  await expect(detail).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Duct vacuum' })).toBeVisible();
});

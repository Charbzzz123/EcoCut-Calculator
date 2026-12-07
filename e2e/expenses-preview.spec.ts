import { expect, test } from '@playwright/test';

test('Expenses demo records one paid job expense and rejects the same vendor receipt', async ({
  page,
}) => {
  await page.goto('/finances');
  await page.getByRole('link', { name: 'Open Expenses demo' }).click();
  const form = page.getByRole('region', { name: 'Record a paid expense' });
  const save = form.getByRole('button', { name: 'Save expense' });
  const history = page.getByRole('region', { name: 'Expense history' });
  const totals = page.locator('dl[aria-label="Cash activity in CAD"]');
  await form.getByRole('combobox', { name: 'Sample job' }).selectOption('garden-1');
  await form.getByLabel('Description').fill('Hedge supplies');
  await form.getByLabel('Amount (CAD)').fill('0.00');
  await save.click();
  await expect(form.getByRole('alert')).toContainText('greater than zero');
  await form.getByLabel('Amount (CAD)').fill('49.99');
  await form.getByLabel('Vendor (optional)').fill('Demo Hardware');
  await form.getByLabel('Sample receipt reference (optional)').fill('SHOP-1');
  await save.click();
  await expect(page.getByRole('status')).toContainText('Sample expense saved');
  await expect(history.getByText('Hedge trimming', { exact: false })).toBeVisible();
  await expect(totals.getByRole('definition').last()).toHaveText('$269.99');
  await form.getByLabel('Description').fill('Duplicate');
  await form.getByLabel('Amount (CAD)').fill('49.99');
  await form.getByLabel('Vendor (optional)').fill('demo hardware');
  await form.getByLabel('Sample receipt reference (optional)').fill('shop-1');
  await save.click();
  await expect(form.getByRole('alert')).toContainText('already exist');
  await expect(totals.getByRole('definition').last()).toHaveText('$269.99');
  await page.getByRole('combobox', { name: 'Filter job' }).selectOption('garden-1');
  await expect(history.getByText('Trimmer service')).toHaveCount(0);
  await expect(totals.getByRole('definition').last()).toHaveText('$49.99');
});

test('Expenses demo dates credits separately and preserves history through corrections', async ({
  page,
}) => {
  await page.goto('/finances/expenses');
  await page.getByRole('button', { name: 'Activity for Trimmer service' }).click();
  const panel = page.getByRole('region', { name: 'Details for Trimmer service' });
  const totals = page.locator('dl[aria-label="Cash activity in CAD"]');
  const submit = panel.getByRole('button', { name: 'Save activity' });
  const action = panel.getByRole('combobox', { name: 'Activity type' });
  const date = panel.getByLabel('Activity date');
  const reason = panel.getByLabel('Reason or reference');
  await panel.getByLabel('Credit amount (CAD)').fill('220.01');
  await date.fill('2026-12-01');
  await reason.fill('Returned part');
  await submit.click();
  await expect(panel.getByRole('alert')).toContainText('remaining expense');
  await panel.getByLabel('Credit amount (CAD)').fill('35.05');
  await submit.click();
  await expect(totals.getByRole('definition').last()).toHaveText('$184.95');
  await page.getByLabel('Activity from').fill('2026-12-01');
  await page.getByLabel('Activity through').fill('2026-12-31');
  await expect(totals.getByRole('definition').last()).toHaveText('-$35.05');
  await action.selectOption('reverse-expense');
  await date.fill('2026-12-02');
  await reason.fill('Incorrect expense');
  await submit.click();
  await expect(panel.getByRole('alert')).toContainText('Reverse the vendor credits');
  await action.selectOption('reverse-credit');
  await panel
    .getByRole('combobox', { name: 'Vendor credit to reverse' })
    .selectOption({ index: 1 });
  await submit.click();
  await expect(totals.getByRole('definition').last()).toHaveText('$0.00');
  await action.selectOption('reverse-expense');
  await date.fill('2026-12-03');
  await reason.fill('Incorrect expense');
  await submit.click();
  await expect(panel.getByText('Expense recorded', { exact: false })).toBeVisible();
  await expect(panel.getByText('Reverse expense', { exact: false })).toBeVisible();
  await expect(totals.getByRole('definition').last()).toHaveText('-$220.00');
  await page.getByLabel('Activity through').fill('2026-11-30');
  await expect(page.getByRole('alert')).toContainText('end date');
  await expect(totals).toBeHidden();
});

test('Expenses demo closes the sample receipt when switching companies', async ({ page }) => {
  await page.goto('/finances/expenses');
  await page.getByRole('button', { name: 'Activity for Trimmer service' }).click();
  await page.getByRole('button', { name: 'View sample receipt' }).click();
  await expect(page.getByText('Sample receipt DEMO-220')).toBeVisible();
  await page.getByRole('combobox', { name: 'Sample company' }).selectOption('ecoair');
  await expect(page.getByText('Sample receipt DEMO-220')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Trimmer service' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Activity for Replacement filters' }).click();
  await page.getByRole('button', { name: 'View sample receipt' }).click();
  await expect(page.getByText('Sample receipt DEMO-085')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Sample receipt DEMO-085')).toHaveCount(0);
});

import { expect, test } from '@playwright/test';
import { backendUrl, seedEntry } from './support';

test('Contracts demo handles loading and retries, then keeps filters local to each company', async ({
  page,
}) => {
  let attempts = 0;
  let release: () => void = () => undefined;
  const firstResponse = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/demo/contracts.json', async (route) => {
    if (++attempts === 1) {
      await firstResponse;
      await route.fulfill({ status: 503 });
    } else {
      await route.continue();
    }
  });
  await page.goto('/finances');
  await page.getByRole('link', { name: 'Open Contracts demo' }).click();
  try {
    await expect(page.getByText('Loading sample contracts')).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole('alert')).toContainText('Could not load');
  await page.getByRole('button', { name: 'Try again' }).click();
  const totals = page.getByRole('definition').filter({ hasText: '$750.00' });
  await expect(totals).toBeVisible();
  await page.getByLabel('Accepted from').fill('2026-11-11');
  await expect(page.getByText('No contracts match these filters.')).toBeVisible();
  await page.getByLabel('Sample company').selectOption('ecoair');
  await expect(page.getByText('No contracts yet.', { exact: false })).toBeVisible();
  await expect(page.getByText('Sample Grove')).toHaveCount(0);
  await expect(page.getByLabel('Accepted from')).toHaveValue('');
  await expect(
    page.getByRole('button', { name: 'Create contract for Sample Skylark' }),
  ).toBeVisible();
});

test('Contracts demo validates payments, records refunds and preserves correction history', async ({
  page,
}) => {
  await page.goto('/finances/contracts');
  await page.getByRole('button', { name: 'Create contract for Sample Orchard' }).click();
  await expect(page.getByRole('heading', { name: 'Create sample contract' })).toBeFocused();
  await expect(page.getByLabel('Agreed amount (CAD)')).toHaveValue('450.00');
  await page.getByLabel('Agreed amount (CAD)').fill('450.999');
  await page.getByRole('button', { name: 'Create contract', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('two decimal places');
  await page.getByLabel('Agreed amount (CAD)').fill('425.20');
  await page.getByRole('button', { name: 'Create contract', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Sample contract created');
  await page.getByLabel('Amount (CAD)', { exact: true }).fill('425.21');
  await page.getByRole('button', { name: 'Record activity' }).click();
  await expect(page.getByRole('alert')).toContainText('outstanding balance');
  await page.getByLabel('Amount (CAD)', { exact: true }).fill('100.05');
  await page.getByRole('button', { name: 'Record activity' }).click();
  await expect(page.getByText('$325.15 outstanding')).toBeVisible();
  await page.getByRole('combobox', { name: 'Activity', exact: true }).selectOption('refund');
  await page.getByRole('combobox', { name: 'Original transaction' }).selectOption({ index: 1 });
  await page.getByLabel('Amount (CAD)', { exact: true }).fill('25.05');
  await page.getByRole('button', { name: 'Record activity' }).click();
  await expect(page.getByText('$350.20 outstanding')).toBeVisible();
  await page.getByRole('combobox', { name: 'Activity', exact: true }).selectOption('reverse');
  await page.getByRole('combobox', { name: 'Original transaction' }).selectOption({ index: 2 });
  await page.getByLabel('Reason').fill('Refund recorded in error');
  await page.getByRole('button', { name: 'Record activity' }).click();
  await expect(page.getByText('$325.15 outstanding')).toBeVisible();
  await expect(page.getByText('Refund recorded in error', { exact: false })).toBeVisible();
  await page.getByRole('combobox', { name: 'Activity', exact: true }).selectOption('cancel');
  await page.getByLabel('Reason').fill('Customer canceled');
  await page.getByRole('button', { name: 'Record activity' }).click();
  await expect(page.getByText('$100.05 credit due')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Activity', exact: true })).toHaveValue('refund');
  await page.getByRole('button', { name: 'Close contract editor' }).click();
  await expect(page.getByRole('heading', { name: 'Contract list' })).toBeFocused();
  await page.getByRole('combobox', { name: 'Status' }).selectOption('Credit due');
  await expect(page.getByText('$100.05 credit due')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Search contracts').fill('orchard');
  await expect(page.getByRole('button', { name: 'Open contract for Sample Grove' })).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Create contract for Sample Orchard' }),
  ).toBeVisible();
});

test('Accepted job opens the Contracts demo without copying client data', async ({
  page,
  request,
}) => {
  const { client, entry } = await seedEntry(request, undefined, 'customer');
  try {
    await page.goto('/clients');
    await page.getByRole('searchbox', { name: 'Search clients' }).fill(client.lastName);
    await page.getByRole('button', { name: new RegExp(client.fullName) }).click();
    await page.getByRole('link', { name: 'Try contract demo' }).click();
    await expect(page.getByRole('heading', { name: 'Create sample contract' })).toBeVisible();
    await expect(page.getByText(client.fullName)).toHaveCount(0);
    await expect(page.getByText('Sample Orchard · Hedge restoration')).toBeVisible();
  } finally {
    const cleanup = await request.delete(`${backendUrl}/entries/${entry.id}`);
    expect(cleanup.ok()).toBe(true);
  }
});

test('Contracts demo handles exact payoff, price reductions and exhausted refunds', async ({
  page,
}) => {
  await page.goto('/finances/contracts');
  const open = page.getByRole('button', { name: 'Open contract for Sample Grove' });
  await open.click();
  const activity = page.getByRole('combobox', { name: 'Activity', exact: true });
  const amount = page.getByLabel('Amount (CAD)', { exact: true });
  const submit = page.getByRole('button', { name: 'Record activity' });
  const paid = page
    .getByRole('region', { name: 'Contract list' })
    .getByText('Paid', { exact: true });
  const date = page.getByLabel('Activity date');
  await date.fill('');
  await amount.fill('750');
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('Enter the activity date');
  await date.fill('2026-11-20');
  await submit.click();
  await expect(paid).toBeVisible();

  await activity.selectOption('amend');
  await page.getByLabel('Agreed amount (CAD)').fill('975');
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('Enter a reason');
  await page.getByLabel('Reason').fill('Scope reduced');
  await submit.click();
  await expect(page.getByText('$25.00 credit due')).toBeVisible();

  await activity.selectOption('refund');
  await amount.fill('25');
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('Choose a transaction');
  const transaction = page.getByRole('combobox', { name: 'Original transaction' });
  await transaction.selectOption({ index: 1 });
  await submit.click();
  await expect(paid).toBeVisible();
  await activity.selectOption('refund');
  await transaction.selectOption({ index: 1 });
  await amount.fill('225.01');
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('exceeds the remaining amount');
  await expect(paid).toBeVisible();

  const companies = page.getByRole('combobox', { name: 'Sample company' });
  await companies.selectOption('ecoair');
  await expect(activity).toHaveCount(0);
  await expect(open).toHaveCount(0);
  await companies.selectOption('ecocut');
  await expect(paid).toBeVisible();
});

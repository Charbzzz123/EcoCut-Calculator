import { expect, test } from '@playwright/test';

test('Expenses demo records a paid expense on a phone without horizontal scrolling', async ({
  page,
}) => {
  await page.goto('/finances/expenses');
  await page.getByLabel('Description', { exact: true }).fill('Parking');
  await page.getByLabel('Amount (CAD)', { exact: true }).fill('6.50');
  await page.getByRole('button', { name: 'Save expense' }).click();
  await expect(page.getByRole('heading', { name: 'Parking' })).toBeVisible();
  await page.getByRole('button', { name: 'Activity for Parking' }).click();
  await expect(page.getByRole('region', { name: 'Details for Parking' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    (await page.viewportSize())!.width,
  );
});

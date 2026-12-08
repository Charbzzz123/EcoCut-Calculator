import { expect, test } from '@playwright/test';

test('Payroll demo adds a missing rate and approves hours on mobile', async ({ page }) => {
  await page.goto('/finances/payroll');
  await page.getByRole('combobox', { name: 'Sample company' }).selectOption('ecoair');
  await expect(page.getByText('Missing pay rate', { exact: true })).toBeVisible();
  await page.getByLabel('Effective date').fill('2026-11-16');
  await page.getByLabel('Rate or salary amount (CAD)').fill('27.50');
  await page.getByRole('button', { name: 'Save pay rate' }).click();
  await page.getByRole('button', { name: /Approve hours for/ }).click();
  await expect(page.getByText('Approved · $110.00 estimated base pay')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    (await page.viewportSize())!.width,
  );
});

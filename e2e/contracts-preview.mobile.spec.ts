import { expect, test } from '@playwright/test';

test('Contracts demo can create a contract on a phone without horizontal scrolling', async ({
  page,
}) => {
  await page.goto('/finances/contracts');
  await page.getByRole('button', { name: 'Create contract for Sample Orchard' }).click();
  await expect(page.getByLabel('Agreed amount (CAD)')).toBeVisible();
  await page.getByRole('button', { name: 'Create contract', exact: true }).click();
  await expect(page.getByText('$450.00 outstanding')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    (await page.viewportSize())!.width,
  );
});

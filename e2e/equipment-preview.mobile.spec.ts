import { expect, test } from '@playwright/test';

test('Equipment demo registers an asset on mobile and checks tag uniqueness per company', async ({
  page,
}) => {
  await page.goto('/finances/equipment');
  await page.getByLabel('Asset tag').fill('cut-01');
  await page.getByLabel('Equipment name').fill('Sample mower');
  const add = page.getByRole('button', { name: 'Add equipment' });
  await add.click();
  await expect(page.getByRole('alert')).toContainText('asset tag is already used');
  await page.getByRole('combobox', { name: 'Sample company' }).selectOption('ecoair');
  await page.getByLabel('Asset tag').fill('cut-01');
  await page.getByLabel('Equipment name').fill('Sample vacuum');
  await add.click();
  await page.getByRole('button', { name: 'Details for Sample vacuum' }).click();
  await expect(page.getByRole('region', { name: 'Sample vacuum details' })).toBeVisible();
  const viewport = page.viewportSize();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    viewport!.width,
  );
});

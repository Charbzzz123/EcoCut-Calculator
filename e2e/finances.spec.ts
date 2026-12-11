import { expect, test } from '@playwright/test';

test('Finance shows address usage, cost estimate, and refreshes from the API', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/addresses/usage', async (route) => {
    requests += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        monthKey: '2026-12',
        caps: {
          autocompleteRequests: 1000,
          placeDetailsRequests: 1000,
        },
        counts: {
          autocompleteRequests: 750,
          placeDetailsRequests: 250,
        },
        thresholds: {
          warn75Reached: true,
          warn90Reached: false,
          hardStopReached: false,
        },
      }),
    });
  });

  await page.goto('/home');
  await page.getByRole('button', { name: /^Finance/ }).click();

  await expect(page).toHaveURL(/\/finances\/?$/);
  await expect(page.getByRole('heading', { name: 'Address usage' })).toBeVisible();
  await expect(page.getByText('Usage is approaching a monthly cap')).toBeVisible();
  await expect(page.locator('.usage-card').filter({ hasText: 'Address searches' })).toContainText(
    /750\s*of 1,000 attempts/,
  );
  await expect(
    page.locator('.usage-card').filter({ hasText: 'Address details checks' }),
  ).toContainText(/250\s*of 1,000 attempts/);
  await expect(page.getByText('$0.00')).toBeVisible();
  await expect(page.getByText('$3.37')).toBeVisible();

  const response = page.waitForResponse(
    (candidate) =>
      candidate.url().includes('/api/addresses/usage') && candidate.request().method() === 'GET',
  );
  await page.getByRole('button', { name: 'Refresh usage' }).click();
  await response;
  expect(requests).toBe(2);

  await page.getByRole('link', { name: 'Back to dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'EcoCut Dashboard' })).toBeVisible();
});

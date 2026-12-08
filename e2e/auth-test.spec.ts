import { expect, test } from '@playwright/test';

test('local Entra sign-in check is clear and limited to the proof endpoint', async ({ page }) => {
  await page.goto('/auth/test');

  await expect(
    page.getByRole('heading', { name: 'Sign-in connection' }),
  ).toBeVisible();
  await expect(page.getByText('This test does not open company data.')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Ready to sign in.');
  await expect(page.getByRole('button', { name: 'Sign in with Entra' })).toBeVisible();
  await expect(page.getByText('No customer records are accessed')).toBeVisible();
});

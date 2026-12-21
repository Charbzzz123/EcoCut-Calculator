import { expect, test } from '@playwright/test';
import { mockCalendar } from './support';

test('home opens the implemented workspaces and returns to the dashboard', async ({ page }) => {
  await page.goto('/home');
  await expect(page.getByRole('heading', { name: 'EcoCut Dashboard' })).toBeVisible();

  const destinations = [
    { action: 'Clients', path: '/clients', heading: 'Client book' },
    { action: 'Manage Employees', path: '/employees/manage', heading: 'Manage employees' },
    { action: 'Start Next Job', path: '/jobs/start', heading: 'Start Next Job' },
    { action: 'Finance', path: '/finances', heading: 'Address usage' },
    { action: 'Client Broadcast', path: '/communications/broadcast', heading: 'Client broadcast' },
    { action: 'Chats', path: '/communications/chats', heading: 'Chats' },
  ];

  for (const destination of destinations) {
    await page.getByRole('button', { name: new RegExp(`^${destination.action}`) }).click();
    await expect(page).toHaveURL(new RegExp(`${destination.path.replaceAll('/', '\\/')}\/?$`));
    await expect(
      page.getByRole('heading', { name: destination.heading, exact: true }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Back to dashboard' }).click();
    await expect(page.getByRole('heading', { name: 'EcoCut Dashboard' })).toBeVisible();
  }

  await expect(
    page.getByRole('button', { name: /^Chats Read customer conversations/ }),
  ).toBeVisible();
  for (const plannedAction of ['Schedule', 'Performance Stats', 'Advanced Options']) {
    const action = page.getByRole('button', { name: new RegExp('^' + plannedAction) });
    await expect(action).toBeVisible();
    await expect(action).toBeDisabled();
    await expect(action).toContainText('Planned ·');
  }
});

test('add entry menu opens both entry variants and closes without saving', async ({ page }) => {
  await mockCalendar(page);
  await page.goto('/home');
  await page.getByRole('button', { name: 'Add Entry' }).click();
  await page.getByRole('button', { name: 'Warm Lead' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).last().click();
  await expect(page.getByRole('dialog')).toBeHidden();

  await page.getByRole('button', { name: 'Add Entry' }).click();
  await page.getByRole('button', { name: 'Customer / Closed' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).last().click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('planned shortcuts stay visible, and keyboard focus stays in the entry dialog', async ({
  page,
}) => {
  await page.goto('/home');
  for (const name of [
    'Schedule Planned',
    'Performance Stats Planned',
    'Advanced Options Planned',
  ]) {
    await expect(page.getByRole('button', { name: new RegExp('^' + name) })).toBeDisabled();
  }
  await expect(page.getByText('$5,240')).toBeHidden();
  const add = page.getByRole('button', { name: 'Add Entry' });
  const warmLead = page.getByRole('button', { name: 'Warm Lead' });
  await add.focus();
  await page.keyboard.press('Enter');
  await expect(add).toHaveAttribute('aria-expanded', 'true');
  await expect(warmLead).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(warmLead).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Save Warm Lead' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeFocused();

  await dialog.getByLabel('First name').fill('Draft');
  await page.keyboard.press('Escape');
  const discard = page.getByRole('dialog', { name: 'Discard changes?' });
  await discard.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog.getByLabel('First name')).toHaveValue('Draft');
  await page.keyboard.press('Escape');
  await discard.getByRole('button', { name: 'Discard changes' }).click();
  await expect(dialog).toBeHidden();
  await expect(add).toBeFocused();
});

test('the empty client book and an unsuccessful search give different next steps', async ({
  page,
}) => {
  await page.route('**/api/entries/clients', (route) => route.fulfill({ json: [] }));
  await page.goto('/clients');
  await expect(page.getByText('Your client book is empty.')).toBeVisible();
  await page.getByRole('searchbox').fill('No such client');
  await expect(page.getByText('No clients match that search yet.')).toBeVisible();
  await page.getByRole('link', { name: 'Add entry' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

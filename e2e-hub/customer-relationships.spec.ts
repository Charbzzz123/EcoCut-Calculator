import { expect, test } from '@playwright/test';

const company = '00000000-0000-4000-8000-000000000001';
const a = 'a'.repeat(64);
const b = 'b'.repeat(64);

test('owners correct referrals and household links without merging contacts', async ({ page }) => {
  let revision = 0;
  let referrer = false;
  let household = false;
  let copied = '';
  const history: {
    revision: number;
    kind: string;
    clientName: string;
    note: string;
    actorId: string;
    recordedAt: string;
  }[] = [];
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/api/hub/companies')
      return route.fulfill({
        json: {
          canManage: false,
          companies: [
            { id: company, slug: 'ecocut', name: 'EcoCut', role: 'owner', pending: false },
          ],
        },
      });
    if (path === '/api/clients/postgres/companies/' + company)
      return route.fulfill({
        json: {
          records: [
            { clientId: a, fullName: 'Alex Sample', address: 'Alex Road' },
            { clientId: b, fullName: 'Morgan Sample', address: 'Morgan Road' },
          ],
          nextCursor: null,
          total: 2,
        },
      });
    if (path === '/api/clients/postgres/companies/' + company + '/' + a)
      return route.fulfill({
        json: {
          fullName: 'Alex Sample',
          address: copied || 'Alex Road',
          phone: '',
          history: [],
          nextCursor: null,
        },
      });
    if (path.endsWith('/contact') && route.request().method() === 'PATCH') {
      copied = route.request().postDataJSON().address;
      return route.fulfill({ json: {} });
    }
    if (path === '/api/relationships/postgres/companies/' + company + '/' + a) {
      if (route.request().method() === 'POST') {
        const command = route.request().postDataJSON();
        expect(command.revision).toBe(revision);
        revision++;
        if (command.kind === 'set-referrer') referrer = true;
        if (command.kind === 'clear-referrer') referrer = false;
        if (command.kind === 'join-household') household = true;
        if (command.kind === 'leave-household') household = false;
        history.unshift({
          revision,
          kind: command.kind,
          clientName: 'Alex Sample',
          note: command.note,
          actorId: 'owner',
          recordedAt: '2027-01-01',
        });
        return route.fulfill({ json: { revision } });
      }
      const other = { id: b, name: 'Morgan Sample', address: 'Morgan Road' };
      return route.fulfill({
        json: {
          client: { id: a, name: 'Alex Sample', address: copied || 'Alex Road' },
          revision,
          referrer: referrer ? other : null,
          householdId: household ? 'group' : null,
          members: household ? [other] : [],
          referred: [],
          history,
          nextBefore: null,
        },
      });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/hub');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('link', { name: 'Open workspace' }).click();
  await page.getByRole('button', { name: 'View history' }).first().click();
  await page.getByRole('link', { name: 'Customer relationships' }).click();
  await expect(page).toHaveTitle('EcoCut | Customer relationships');
  await expect(page.locator('main')).toHaveAttribute('data-company', 'ecocut');
  const confirm = async () =>
    page
      .getByRole('dialog', { name: 'Change customer relationship?' })
      .getByRole('button', { name: 'Save change' })
      .click();
  await page.getByRole('button', { name: 'Set or correct referrer' }).click();
  await page.getByLabel('Client name or contact').fill('Morgan');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await confirm();
  await expect(page.getByText('Referred by')).toBeVisible();
  await page.getByRole('button', { name: 'Remove referrer' }).click();
  await confirm();
  await expect(page.getByText('No referrer recorded.')).toBeVisible();
  await page.getByRole('button', { name: 'Join another client’s household' }).click();
  await page.getByLabel('Client name or contact').fill('Morgan');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await confirm();
  await expect(page.getByText('Household membership active.')).toBeVisible();
  await page.getByRole('button', { name: 'Copy address' }).click();
  await page
    .getByRole('dialog', { name: 'Copy address?' })
    .getByRole('button', { name: 'Copy address' })
    .click();
  await expect(page.getByText('Morgan Road', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove from household' }).click();
  await confirm();
  await expect(page.getByText('No household assigned.')).toBeVisible();
  await expect(page.getByText(/leave-household/)).toBeVisible();
  expect(revision).toBe(4);
});

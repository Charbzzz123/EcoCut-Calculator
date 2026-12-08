import { expect, test } from '@playwright/test';

test('Payroll demo locks reviewed hours and tracks net pay and remittance separately', async ({
  page,
}) => {
  await page.goto('/finances');
  await page.getByRole('link', { name: 'Open Payroll demo' }).click();
  const statement = page.getByRole('region', { name: 'Review a provider statement' });
  await statement.getByLabel('Period start').fill('2026-11-15');
  await statement.getByLabel('Period end').fill('2026-11-21');
  await statement.getByLabel('Statement reference').fill('SAMPLE-001');
  await statement.getByLabel('Gross pay (CAD)').fill('1000');
  await statement.getByLabel('Employee withholdings (CAD)').fill('200');
  await statement.getByLabel('Employer contributions (CAD)').fill('100');
  const lock = statement.getByRole('button', { name: 'Save and lock review' });
  await lock.click();
  await expect(statement.getByRole('alert')).toContainText('Approve all recorded hours');
  await page.getByRole('button', { name: 'Approve hours for 2026-11-15 at 08:00' }).click();
  await page.getByRole('button', { name: 'Approve hours for 2026-11-16 at 09:00' }).click();
  await expect(page.getByText('Approved · $125.00 estimated base pay')).toBeVisible();
  await expect(page.getByText('Approved · $90.00 estimated base pay')).toBeVisible();
  await lock.click();
  await page.getByRole('button', { name: 'Details for SAMPLE-001' }).click();
  const detail = page.getByRole('region', { name: 'SAMPLE-001 details' });
  await expect(detail.getByText('Job $125.00 · Overhead $90.00', { exact: false })).toBeVisible();

  const outstanding = detail
    .locator('dl > div')
    .filter({ has: page.getByText('Outstanding', { exact: true }) });
  await expect(outstanding).toContainText('$1,100.00');
  await detail.getByLabel('External payment date').fill('2026-11-22');
  await detail.getByRole('button', { name: 'Record net pay' }).click();
  await expect(outstanding).toContainText('$300.00');
  await detail.getByLabel('External payment date').fill('2026-11-25');
  await detail.getByRole('button', { name: 'Record remittance' }).click();
  await expect(outstanding).toContainText('$0.00');

  await page.getByLabel('Work date').fill('2026-11-17');
  await page.getByLabel('Start time').fill('08:00');
  await page.getByLabel('End time').fill('09:00');
  await page.getByRole('button', { name: 'Add hours' }).click();
  await expect(page.getByRole('alert')).toContainText('pay period is already locked');
  await page.getByRole('combobox', { name: 'Sample company' }).selectOption('ecoair');
  await expect(page.getByText('SAMPLE-001')).toHaveCount(0);
  await expect(page.getByText('Missing pay rate', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Approve hours for/ })).toHaveCount(0);
});

test('Payroll demo flags overlapping hours and keeps salary out of hourly estimates', async ({
  page,
}) => {
  await page.goto('/finances/payroll');
  const hours = page.getByRole('region', { name: 'Hours to review' });
  await hours.getByLabel('Work date').fill('2026-11-15');
  await hours.getByLabel('Start time').fill('12:30');
  await hours.getByLabel('End time').fill('13:30');
  await hours.getByRole('button', { name: 'Add hours' }).click();
  await expect(hours.getByRole('alert')).toContainText('overlaps');
  await page.getByRole('combobox', { name: 'Sample employee' }).selectOption('cut-salary');
  await expect(page.getByText('Biweekly salary · $1,600.00')).toBeVisible();
  await hours.getByLabel('Work date').fill('2026-11-15');
  await hours.getByLabel('Start time').fill('12:30');
  await hours.getByLabel('End time').fill('13:30');
  await hours.getByRole('button', { name: 'Add hours' }).click();
  await hours.getByRole('button', { name: /Approve hours for/ }).click();
  await expect(hours.getByText('Approved · Covered by salary')).toBeVisible();
});

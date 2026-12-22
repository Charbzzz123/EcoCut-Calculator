const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

async function verifyBrowserCrew({ page, restart, jobId, onStarted }) {
  const button = (p, name) => p.getByRole('button', { name, exact: true });
  const navigate = (p, path) => p.goto(new URL(path, p.url()).href);
  await navigate(page, '/jobs/start');
  await expect(
    page.getByRole('heading', { name: 'Start Next Job', exact: true }),
  ).toBeVisible();
  await button(page, 'Start now').click();
  await page.getByLabel('Linked client job mode *').selectOption(jobId);
  await button(page, 'Continue to Step 2').click();
  for (const name of ['Ada Pine', 'Ben Elm']) {
    const card = page
      .locator('.crew-card')
      .filter({ has: page.getByRole('heading', { name, exact: true }) });
    await button(card, 'Select').click();
  }
  await button(page, 'Continue to Step 3').click();
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().includes('/assignments'),
  );
  await button(page, 'Save assignment').click();
  const response = await saved;
  assert.ok(response.ok(), await response.text());
  const result = await response.json();
  const payload = response.request().postDataJSON();
  assert.equal(result.createdHistory.length, 2);
  await onStarted(result, payload);
  await expect(
    page.getByText('Job started with 2 crew member(s).', { exact: true }),
  ).toBeVisible();
  // Saving clears the draft selection. Select the crew again to inspect their history.
  await page.getByLabel('Linked client job mode *').selectOption('__manual__');
  await button(page, 'Continue to Step 2').click();
  for (const name of ['Ada Pine', 'Ben Elm']) {
    const card = page
      .locator('.crew-card')
      .filter({ has: page.getByRole('heading', { name, exact: true }) });
    await button(card, 'Select').click();
  }
  await button(page, 'Scheduled history').click();
  await expect(
    page.getByRole('article', { name: 'Selected crew history' }),
  ).toBeVisible();
  const cards = page.locator('.history-card');
  const ada = cards.filter({ hasText: 'Ada Pine' });
  const ben = cards.filter({ hasText: 'Ben Elm' });
  await expect(ada).toBeVisible();
  await expect(ben).toBeVisible();
  await button(ada, 'Clock out member').click();
  const clockOut = page.getByRole('dialog', { name: 'Clock out crew member' });
  await clockOut.getByLabel('Clock-out note (optional)').fill('Leaving early');
  await button(clockOut, 'Clock out').click();
  await expect(ada).toContainText('Leaving early');
  const finished = page.waitForResponse(
    (r) => r.url().endsWith('/end') && r.request().method() === 'POST',
  );
  await button(ben, 'End job').click();
  const end = page.getByRole('dialog', { name: 'End job?' });
  await end.getByLabel('Completion note (optional)').fill('Finished');
  await button(end, 'End job').click();
  assert.equal((await finished).status(), 201);
  await expect(ben).toContainText('completed');
  page = await restart();
  await navigate(page, '/employees/manage');
  for (const name of ['Ada Pine', 'Ben Elm']) {
    const card = page.locator('.employee-card').filter({ hasText: name });
    await card.click();
    await button(card, 'History').click();
    const timeline = page.getByRole('region', {
      name: 'Employee history timeline',
    });
    await expect(timeline).toContainText(/Jobs: 1 .*Completed: 1/);
    await expect(timeline).toContainText(/Total hours:/);
    await button(timeline, 'Close').click();
  }
  return page;
}

module.exports = { verifyBrowserCrew };

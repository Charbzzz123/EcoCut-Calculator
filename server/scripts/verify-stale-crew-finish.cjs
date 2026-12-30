const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

async function verifyStaleCrewFinish({
  page,
  ownerToken,
  activeIds,
  changeCrew,
  totals,
  counts,
  readClocks,
}) {
  const url = new URL(page.url());
  const stale = await page.context().newPage();
  try {
    await stale.setViewportSize({ width: 1440, height: 844 });
    await stale.route('**/*', (route) => {
      const target = new URL(route.request().url());
      if (target.origin !== url.origin) return route.abort();
      if (!target.pathname.startsWith('/api/')) return route.continue();
      return route.continue({
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + ownerToken,
        },
      });
    });
    await stale.goto(url.origin + '/hub');
    await stale
      .getByRole('button', { name: 'Sign in', exact: true })
      .press('Enter');
    await expect(
      stale.getByRole('link', { name: 'Open workspace' }).first(),
    ).toBeVisible();
    await stale.goto(url.href);
    const row = stale
      .getByRole('list', { name: 'Workspace records' })
      .getByRole('listitem');
    const finish = () =>
      row.getByRole('button', { name: 'Finish job', exact: true });
    const form = stale.getByRole('region', { name: 'Finish crew work' });
    const note = form.getByLabel('Note', { exact: true });
    await expect(row).toContainText('2 on the clock');
    await finish().press('Enter');
    await expect(form).toContainText('Robin Rehearsal');
    await expect(form).toContainText('Lee Rehearsal');
    await note.fill('Stale two-tab finish note');

    await changeCrew();
    const fromOtherTab = await totals();
    const control = await counts();
    const clocksAfterEarlyExit = await readClocks();
    assert.deepEqual(fromOtherTab, { hours: 0.25, open: 1, unverified: 0 });
    await expect(form).toContainText('Robin Rehearsal');
    await expect(form).toContainText('Lee Rehearsal');
    const rejected = stale.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith('/end'),
    );
    await form
      .getByRole('button', { name: 'Confirm', exact: true })
      .press('Enter');
    const reply = await rejected;
    assert.equal(reply.status(), 409);
    const { activeIds: submitted, completionNote } = reply
      .request()
      .postDataJSON();
    assert.deepEqual(new Set(submitted), new Set(activeIds));
    assert.equal(completionNote, 'Stale two-tab finish note');

    const alert = stale.getByRole('alert');
    await expect(alert).toContainText('This confirmation was blocked.');
    await expect(alert).toBeFocused();
    await expect(form).toHaveCount(0);
    await expect(row).toContainText('1 on the clock');
    await expect(row).toContainText('Synthetic early exit');
    await expect(row).not.toContainText('Stale two-tab finish note');
    assert.deepEqual(await totals(), fromOtherTab);
    assert.deepEqual(await counts(), control);
    assert.deepEqual(await readClocks(), clocksAfterEarlyExit);

    await finish().press('Enter');
    await expect(form).toContainText('Lee Rehearsal');
    await expect(form).not.toContainText('Robin Rehearsal');
    await expect(note).toHaveValue('');
    await form
      .getByRole('button', { name: 'Cancel', exact: true })
      .press('Enter');
    await expect(form).toHaveCount(0);
    assert.deepEqual(await totals(), fromOtherTab);
  } finally {
    await stale.close();
  }
}

module.exports = { verifyStaleCrewFinish };

const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

async function verifyPendingLeadSwitch({
  page,
  admin,
  origin,
  ownerToken,
  first,
  second,
}) {
  const workspace = (company) => origin + '/hub/workspace/' + company;
  const picker = page.getByLabel('Company', { exact: true });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const notice = page.getByRole('region', { name: 'Lead save', exact: true });
  const stored = async (lastName) =>
    (
      await admin.query(
        `SELECT company_id, id FROM crm_entries.opportunities
      WHERE company_id IN ($1, $2) AND legacy_entry->'form'->>'lastName'=$3`,
        [first, second, lastName],
      )
    ).rows;

  async function switchTo(company) {
    await picker.selectOption(company);
    await expect(page).toHaveURL(workspace(company) + '/jobs');
    await expect(picker).toHaveValue(company);
    await expect(
      page.getByRole('list', { name: 'Workspace records' }),
    ).toBeVisible();
  }

  for (const { source, target, width, lastName, lost } of [
    {
      source: first,
      target: second,
      width: 390,
      lastName: 'Switchproof',
      lost: false,
    },
    {
      source: second,
      target: first,
      width: 1440,
      lastName: 'Retryproof',
      lost: true,
    },
  ]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(workspace(source) + '/jobs');
    await expect(picker).toHaveValue(source);
    const path = origin + '/api/entries/postgres/companies/' + source;
    let sent;
    const { promise: release, resolve: releaseResponse } =
      Promise.withResolvers();
    let settled = false;
    try {
      await page.route(path, async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        const request = route.request();
        const details = {
          body: request.postDataJSON(),
          key: request.headers()['idempotency-key'],
        };
        const response = lost
          ? null
          : await route.fetch({
              headers: {
                ...request.headers(),
                authorization: 'Bearer ' + ownerToken,
              },
            });
        sent = { ...details, status: response?.status() };
        await release;
        if (response) await route.fulfill({ response });
        else await route.abort('failed');
        settled = true;
      });
      await page.getByText('Add warm lead', { exact: true }).click();
      for (const [label, value] of Object.entries({
        'First name': 'Synthetic',
        'Last name': lastName,
        Address: '94 Company Trial Road',
        Phone: lost ? '5145550141' : '5145550142',
        'Job type': 'Trial service',
        'Job value': '235',
      }))
        await page.getByLabel(label, { exact: true }).fill(value);
      await button('Save lead').click();
      await expect(notice).toContainText('Saving a lead');
      await expect.poll(() => sent?.key).toBeTruthy();
      if (!lost) assert.equal(sent.status, 201);
      await switchTo(target);
      await expect(notice).toHaveCount(0);
      await expect(page.getByText(lastName)).toHaveCount(0);
      await page.getByText('Add warm lead', { exact: true }).click();
      await expect(page.getByLabel('Last name', { exact: true })).toHaveValue(
        '',
      );
      releaseResponse();
      await expect.poll(() => settled).toBe(true);
      await page.unroute(path);
      await expect(page).toHaveURL(workspace(target) + '/jobs');
      await expect(notice).toHaveCount(0);
      await expect(page.getByLabel('Last name', { exact: true })).toHaveValue(
        '',
      );
      assert.deepEqual(
        (await stored(lastName)).map((row) => row.company_id),
        lost ? [] : [source],
      );

      await switchTo(source);
      if (lost) {
        await expect(notice).toContainText('Lead could not be confirmed');
        const retried = page.waitForRequest(
          (request) => request.url() === path && request.method() === 'POST',
        );
        await button('Retry original lead').click();
        const retry = await retried;
        assert.equal(retry.headers()['idempotency-key'], sent.key);
        assert.deepEqual(retry.postDataJSON(), sent.body);
      } else {
        await expect(notice).toContainText('Lead saved');
        await notice.getByRole('link', { name: 'Open saved lead' }).click();
      }
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === '/hub/workspace/' + source + '/jobs' &&
          url.searchParams.has('job'),
      );
      const saved = page
        .getByRole('list', { name: 'Workspace records' })
        .getByRole('listitem')
        .filter({ hasText: lastName });
      await expect(saved).toBeVisible();
      const records = await stored(lastName);
      assert.equal(records.length, 1);
      assert.equal(records[0].company_id, source);
      await expect(page).toHaveURL(
        workspace(source) + '/jobs?job=' + records[0].id,
      );
    } finally {
      releaseResponse();
      await page.unroute(path);
    }
  }
}

module.exports = { verifyPendingLeadSwitch };

const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

async function verifyCrewWriteSwitch({
  page,
  companyId,
  otherCompanyId,
  ownerToken,
  jobId,
  endpoint,
  action,
  blockedAction,
  loseReply,
  counts,
  totals,
  expectedBefore,
  expectedAfter,
}) {
  const source = page.url();
  const { origin, pathname } = new URL(source);
  const section = pathname.split('/').at(-1);
  const destination =
    origin + '/hub/workspace/' + otherCompanyId + '/' + section;
  const review = origin + '/hub/workspace/' + companyId + '/runs?job=' + jobId;
  const url =
    origin + '/api/employees/postgres/companies/' + companyId + endpoint;
  const picker = page.getByLabel('Company', { exact: true });
  const notice = page.getByRole('region', { name: 'Crew update' });
  const control = await counts();
  const { promise: release, resolve: proceed } = Promise.withResolvers();
  let command;
  let status;
  let writes = 0;
  await page.route(url, async (route) => {
    writes++;
    command = route.request().postDataJSON();
    if (!loseReply) await release;
    const reply = await route.fetch({
      headers: {
        ...route.request().headers(),
        authorization: 'Bearer ' + ownerToken,
      },
    });
    status = reply.status();
    if (loseReply) {
      await release;
      await route.abort('failed');
    } else await route.fulfill({ response: reply });
  });

  try {
    await action.press('Enter');
    await expect(notice).toContainText('Saving crew update');
    await expect.poll(() => Boolean(command)).toBe(true);
    if (loseReply) await expect.poll(() => status).toBe(201);
    await picker.selectOption(otherCompanyId);
    await expect(page).toHaveURL(destination);
    await expect(picker).toHaveValue(otherCompanyId);
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Start job' })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole('region', { name: 'Finish crew work' }),
    ).toHaveCount(0);
    await expect(
      page.getByText('Synthetic early exit', { exact: true }),
    ).toHaveCount(0);
    assert.deepEqual(await counts(), control);
    assert.deepEqual(
      await totals(),
      loseReply ? expectedAfter : expectedBefore,
    );
    if (loseReply) proceed();

    await page.goBack();
    await expect(page).toHaveURL(source);
    if (loseReply) {
      await expect(notice).toContainText('Crew update could not be confirmed');
      await expect(blockedAction).toBeDisabled();
    } else {
      await expect(notice).toContainText('Saving crew update');
      await expect(blockedAction).toBeDisabled();
      proceed();
      await expect(notice).toContainText('Crew update saved');
    }
    await notice
      .getByRole('button', { name: /Check crew and hours for/ })
      .press('Enter');
    await expect(page).toHaveURL(review);
    await expect(notice).toHaveCount(0);
    assert.deepEqual(await totals(), expectedAfter);
    assert.deepEqual(await counts(), control);
    assert.equal(status, 201);
    assert.equal(writes, 1);
    return command;
  } finally {
    proceed();
    await page.unroute(url);
  }
}

module.exports = { verifyCrewWriteSwitch };

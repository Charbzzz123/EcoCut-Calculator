const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

async function verifyBookingSaveSwitch({
  page,
  call,
  admin,
  origin,
  ownerToken,
  clients,
}) {
  const api = ({ company, jobId }) =>
    '/entries/postgres/companies/' + company + '/' + jobId + '/calendar';
  const workspace = ({ company }) =>
    origin + '/hub/workspace/' + company + '/jobs';
  const jobUrl = (fixture) => workspace(fixture) + '?job=' + fixture.jobId;
  const picker = page.getByLabel('Company', { exact: true });
  const edit = page.getByRole('button', {
    name: 'Schedule or move',
    exact: true,
  });
  const notice = page.getByRole('region', { name: 'Booking update' });
  const editor = page.getByRole('region', { name: 'Local booking' });
  const startInput = editor.getByLabel('Start', { exact: true });
  const endInput = editor.getByLabel('End', { exact: true });

  async function stored(fixture) {
    const { rows } = await admin.query(
      'SELECT calendar,calendar_revision::int AS revision,booking_history FROM crm_entries.jobs WHERE company_id=$1 AND opportunity_id=$2',
      [fixture.company, fixture.jobId],
    );
    assert.equal(rows.length, 1);
    return rows[0];
  }

  for (const fixture of clients) {
    await call('put', api(fixture), ownerToken)
      .send({
        expectedRevision: '0',
        start: '2098-01-02T15:00:00.000Z',
        end: '2098-01-02T16:00:00.000Z',
      })
      .expect(200);
  }

  for (const [index, source] of clients.entries()) {
    const destination = clients[1 - index];
    const lostReply = index === 0;
    const width = lostReply ? 1440 : 390;
    const original = await stored(source);
    const control = await stored(destination);
    const newStart = '2098-01-0' + (index + 4) + 'T10:15';
    const newEnd = '2098-01-0' + (index + 4) + 'T11:15';
    const url = origin + '/api' + api(source);
    const { promise: release, resolve: proceed } = Promise.withResolvers();
    let sent;
    let committed;
    let writes = 0;
    await page.setViewportSize({ width, height: 844 });
    await page.goto(jobUrl(source));
    await edit.press('Enter');
    await startInput.fill(newStart);
    await endInput.fill(newEnd);
    const holdWrite = async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      writes++;
      sent = route.request().postDataJSON();
      if (!lostReply) await release;
      const reply = await route.fetch({
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + ownerToken,
        },
      });
      committed = reply.status();
      if (lostReply) {
        await release;
        await route.abort('failed');
      } else await route.fulfill({ response: reply });
    };
    await page.route(url, holdWrite);
    try {
      await editor
        .getByRole('button', { name: 'Save booking', exact: true })
        .press('Enter');
      await expect(notice).toContainText('Saving booking');
      await expect
        .poll(() => sent?.expectedRevision)
        .toBe(String(original.revision));
      if (lostReply) await expect.poll(() => committed).toBe(200);

      await picker.selectOption(destination.company);
      await expect(page).toHaveURL(workspace(destination));
      await expect(picker).toHaveValue(destination.company);
      await expect(notice).toHaveCount(0);
      await expect(editor).toHaveCount(0);
      assert.deepEqual(await stored(destination), control);
      if (lostReply) proceed();
      else assert.deepEqual(await stored(source), original);

      await page.goBack();
      await expect(page).toHaveURL(jobUrl(source));
      if (lostReply)
        await expect(notice).toContainText('Booking could not be confirmed');
      else {
        await expect(notice).toContainText('Saving booking');
        await expect(edit).toBeDisabled();
        proceed();
        await expect(notice).toContainText('Booking saved');
      }
      const check = notice.getByRole('button', { name: /Check booking for/ });
      await check.press('Enter');
      await expect(page).toHaveURL(jobUrl(source));
      await expect(notice).toHaveCount(0);
      await edit.press('Enter');
      await expect(startInput).toHaveValue(newStart);
      await expect(endInput).toHaveValue(newEnd);
      await expect(editor).toContainText(source.address);
      await expect(editor).not.toContainText(destination.address);
      await page.reload();
      await edit.press('Enter');
      await expect(startInput).toHaveValue(newStart);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
      const saved = await stored(source);
      assert.equal(committed, 200);
      assert.equal(writes, 1);
      assert.equal(saved.revision, original.revision + 1);
      assert.equal(
        saved.booking_history.length,
        original.booking_history.length + 1,
      );
      assert.equal(saved.booking_history.at(-1).start, original.calendar.start);
      assert.equal(saved.calendar.start, sent.start);
      assert.equal(saved.calendar.end, sent.end);
      assert.deepEqual(await stored(destination), control);
    } finally {
      proceed();
      await page.unroute(url, holdWrite);
    }
  }
  console.log(
    'In-flight booking moves stayed with the original company and saved one revision each.',
  );
}

module.exports = { verifyBookingSaveSwitch };

const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

async function verifyShiftBoundaries({
  page,
  openJob,
  job,
  crew,
  api,
  send,
  setPlannerTime,
}) {
  // Toronto midnight is 04:00 UTC in June.
  const beforeMidnight = '2099-06-09T03:30:00.000Z';
  const afterMidnight = '2099-06-09T04:15:00.000Z';
  const overnight = { start: beforeMidnight, end: '2099-06-09T04:30:00.000Z' };
  const id = await job({
    start: '2099-06-09T03:15:00.000Z',
    end: overnight.end,
  });
  const calendar = api('entries') + '/' + id + '/calendar';
  const button = (name) => page.getByRole('button', { name, exact: true });
  const editor = page.getByRole('region', { name: 'Local booking' });
  const save = editor.getByRole('button', {
    name: 'Save booking',
    exact: true,
  });
  const fields = async (start, end) => {
    await editor.getByLabel('Start', { exact: true }).fill(start);
    await editor.getByLabel('End', { exact: true }).fill(end);
  };

  const editingTime = '2099-06-09T03:25:00.000Z';
  setPlannerTime(editingTime);
  await page.clock.setFixedTime(new Date(editingTime));
  await openJob(id);
  await button('Schedule or move').press('Enter');
  await expect(editor).toContainText('America/Toronto');
  const baseline = (await send('get', calendar).expect(200)).body;
  const writes = [];
  const countBookingWrites = (req) => {
    if (
      new URL(req.url()).pathname === '/api' + calendar &&
      req.method() !== 'GET'
    ) {
      writes.push(req.method());
    }
  };
  page.on('request', countBookingWrites);
  try {
    for (const [start, end] of [
      ['2099-06-08T23:30', '2099-06-08T23:20'], // Reversed.
      ['2099-03-08T02:30', '2099-03-08T03:30'], // Spring gap in Toronto.
      ['2099-11-01T01:30', '2099-11-01T02:30'], // Fall repeated hour.
    ]) {
      await fields(start, end);
      await save.click();
      await expect(editor.getByRole('alert')).toContainText(
        'Choose a valid time range',
      );
    }
    assert.deepEqual(writes, []);
    assert.deepEqual((await send('get', calendar).expect(200)).body, baseline);

    await fields('2099-06-08T23:30', '2099-06-09T00:30');
    await save.click();
    await expect(
      page.getByRole('heading', { name: 'Booking saved' }),
    ).toBeVisible();
    assert.deepEqual(writes, ['PATCH']);
    const saved = (await send('get', calendar).expect(200)).body;
    assert.deepEqual(saved.calendar, overnight);
    assert.notEqual(saved.revision, baseline.revision);
  } finally {
    page.off('request', countBookingWrites);
  }

  const touching = await crew('Nico', '(438) 555-0183');
  const overlapping = await crew('Paz', '(438) 555-0184');
  const plan = (employeeId, address, start, end) =>
    send('post', api('employees') + '/assignments/start-next-job').send({
      jobLabel: 'Trim',
      address,
      scheduledStart: start,
      scheduledEnd: end,
      employeeIds: [employeeId],
    });
  await plan(
    touching.id,
    'Touching Synthetic Lane',
    overnight.end,
    '2099-06-09T05:30:00.000Z',
  ).expect(201);
  await plan(
    overlapping.id,
    'Overlapping Synthetic Lane',
    '2099-06-09T04:29:00.000Z',
    '2099-06-09T05:30:00.000Z',
  ).expect(201);
  await plan(
    touching.id,
    'Earlier Synthetic Lane',
    '2099-06-09T02:30:00.000Z',
    beforeMidnight,
  ).expect(201);
  const denied = await plan(
    overlapping.id,
    'Overnight Synthetic Lane',
    overnight.start,
    overnight.end,
  ).expect(409);
  assert.match(
    denied.body.message,
    /Paz .*overlaps.*Overlapping Synthetic Lane/,
  );

  setPlannerTime(beforeMidnight);
  await page.clock.setFixedTime(new Date(beforeMidnight));
  await openJob(id);
  await button('Assign crew').press('Enter');
  const nico = page.getByRole('checkbox', { name: /^Nico Parallelproof/ });
  const paz = page.getByRole('checkbox', { name: /^Paz Parallelproof/ });
  await expect(nico).toBeEnabled();
  await expect(paz).toBeDisabled();
  await expect(
    page.getByText(/Overlaps.*Overlapping Synthetic Lane/),
  ).toBeVisible();
  await nico.check();
  await expect(button('Start job')).toBeEnabled();
  await button('Cancel').press('Enter');

  setPlannerTime(afterMidnight);
  await page.clock.setFixedTime(new Date(afterMidnight));
  await page
    .getByRole('link', { name: 'Dashboard', exact: true })
    .press('Enter');
  await page.getByRole('link', { name: 'Next up', exact: true }).press('Enter');
  await page
    .getByLabel('Client, service or address', { exact: true })
    .fill('Overnight boundary');
  const row = page
    .getByRole('list', { name: 'Workspace records' })
    .getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Due now');
  await expect(row).toContainText('America/Toronto');
  await expect(row.getByRole('button', { name: 'Assign crew' })).toBeEnabled();
  const date = page.getByLabel('Booking date', { exact: true });
  await date.fill('2099-06-09');
  await expect(row).toContainText('No matching upcoming bookings');
  await date.fill('2099-06-08');
  await expect(row).toContainText('Due now');
  const totals = await send(
    'get',
    api('employees') + '/history?view=totals&job=' + id,
  ).expect(200);
  assert.deepEqual(totals.body, { hours: 0, open: 0, unverified: 0 });

  // Match the rejected overlap's dates exactly, this time with a compatible crew.
  await plan(
    touching.id,
    'Overnight Synthetic Lane',
    overnight.start,
    overnight.end,
  ).expect(201);
  console.log(
    'Back-to-back crew windows fit an overnight booking, a one-minute overlap does not, and invalid local times leave the booking unchanged.',
  );
}

module.exports = { verifyShiftBoundaries };

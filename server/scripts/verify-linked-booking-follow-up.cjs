const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { expect } = require('@playwright/test');

async function verifyLinkedBookingFollowUp({
  page,
  call,
  admin,
  origin,
  ownerToken,
  company,
  otherCompany,
}) {
  const api = (area, id = company) => '/' + area + '/postgres/companies/' + id;
  const send = (method, path) => call(method, path, ownerToken);
  const open = (section) =>
    page.goto(origin + '/hub/workspace/' + company + '/' + section);
  const button = (name, root = page) =>
    root.getByRole('button', { name, exact: true });
  const link = (name, root = page) =>
    root.getByRole('link', { name, exact: true });
  const record = page
    .getByRole('list', { name: 'Workspace records' })
    .getByRole('listitem')
    .filter({ hasText: 'Harper Weatherproof' });
  const card = page
    .getByRole('article')
    .filter({ hasText: 'Harper Weatherproof' });
  const editor = page.getByRole('region', { name: 'Local booking' });
  const note = 'Confirm gate access';
  const dueOn = '2098-08-03';
  const window = {
    start: '2098-08-04T14:00:00.000Z',
    end: '2098-08-04T15:00:00.000Z',
  };
  const delayed = {
    start: '2098-09-03T14:00:00.000Z',
    end: '2098-09-03T15:00:00.000Z',
  };
  const linked = { ...window, eventId: 'qa-3-fake-calendar-event' };

  async function create(companyId) {
    const { body } = await send('post', api('entries', companyId))
      .set('Idempotency-Key', randomUUID())
      .send({
        variant: 'customer',
        form: {
          firstName: 'Harper',
          lastName: 'Weatherproof',
          address: '77 Synthetic Gate',
          email: 'weatherproof@example.test',
          jobType: 'Trim',
          jobValue: '120',
        },
        hedges: {},
      })
      .expect(201);
    return body.id;
  }
  const id = await create(company);
  const control = await create(otherCompany);
  const pathWithBooking = (companyId, jobId) =>
    api('entries', companyId) + '/' + jobId + '/calendar';
  const bookingPath = pathWithBooking(company, id);
  const read = async (path) => (await send('get', path).expect(200)).body;
  const readBooking = () => read(bookingPath);
  const followUp = api('follow-ups') + '/' + id;
  const history = () => read(followUp + '/history');
  const book = async (path, slot) => {
    const { revision } = await read(path);
    await send('put', path)
      .send({ expectedRevision: revision, ...slot })
      .expect(200);
  };
  const controlPath = pathWithBooking(otherCompany, control);
  await book(controlPath, delayed);
  const originalControl = await read(controlPath);
  await send('post', followUp)
    .send({
      requestId: randomUUID(),
      revision: 0,
      kind: 'create',
      action: note,
      dueOn,
      notes: 'Side gate',
    })
    .expect(200);
  const initialHistory = await history();
  await book(bookingPath, window);

  async function showFollowUp() {
    await link('Dashboard').click();
    await expect(
      page.getByRole('heading', { name: 'Company dashboard' }),
    ).toBeVisible();
    await link('Follow-ups').click();
    await expect(page).toHaveURL(
      origin + '/hub/workspace/' + company + '/follow-ups',
    );
    const more = button('Load more opportunities');
    await expect(button('Refresh')).toBeEnabled();
    while (!(await card.count()) && (await more.count())) {
      const count = await page.getByRole('article').count();
      await more.click();
      await expect(button('Refresh')).toBeEnabled();
      assert.ok((await page.getByRole('article').count()) > count);
    }
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(note + ' · Due ' + dueOn);
  }
  async function returnToJob() {
    await link('View in Jobs', card).press('Enter');
    await expect(record).toBeVisible();
    assert.equal(new URL(page.url()).searchParams.get('job'), id);
  }
  async function fillSlot(slot) {
    await editor
      .getByLabel('Start', { exact: true })
      .fill(slot.start.slice(0, 16));
    await editor.getByLabel('End', { exact: true }).fill(slot.end.slice(0, 16));
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await open('jobs?job=' + id);
  for (const slot of [delayed, window]) {
    await button('Schedule or move', record).press('Enter');
    await expect(editor).toContainText('Times in UTC');
    await fillSlot(slot);
    await button('Save booking', editor).press('Enter');
    await expect(
      page.getByRole('heading', { name: 'Booking saved' }),
    ).toBeVisible();
    assert.deepEqual((await readBooking()).calendar, slot);
    await showFollowUp();
    await expect(button('Review follow-up', card)).toBeVisible();
    await returnToJob();
  }
  assert.deepEqual(await history(), initialHistory);

  const {
    rows: [weatherJob],
  } = await admin.query(
    'SELECT booking_history FROM crm_entries.jobs WHERE company_id=$1 AND opportunity_id=$2',
    [company, id],
  );
  assert.deepEqual(
    weatherJob.booking_history.map(({ start, end }) => ({ start, end })),
    [window, delayed],
  );
  const { revision } = await readBooking();
  await send('delete', bookingPath)
    .query({ expectedRevision: revision })
    .expect(200);
  await showFollowUp();
  await button('Reschedule', card).press('Enter');
  await expect(card.getByLabel('Due date')).toHaveValue(dueOn);
  await expect(card.getByLabel('Notes (optional)')).toHaveValue('Side gate');
  await button('Cancel', card).press('Enter');
  await returnToJob();
  await book(bookingPath, window);
  await page.reload();
  await button('Schedule or move', record).press('Enter');
  await fillSlot(delayed);

  // Simulate a calendar link arriving while the operator is reviewing a local move.
  await admin.query(
    'UPDATE crm_entries.jobs SET calendar=$3 WHERE company_id=$1 AND opportunity_id=$2',
    [company, id, linked],
  );
  const originalLink = await readBooking();
  const write = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api' + bookingPath &&
      response.request().method() === 'PATCH',
  );
  await button('Save booking', editor).press('Enter');
  assert.equal((await write).status(), 409);
  await expect(page.getByRole('alert')).toContainText(
    'Booking could not be confirmed',
  );
  await expect(record).toContainText('Calendar-linked booking');
  await expect(record).toContainText('Manage changes in the linked calendar');
  await expect(button('Schedule or move', record)).toHaveCount(0);
  await expect(button('Move to today', record)).toHaveCount(0);

  await send('delete', bookingPath)
    .query({ expectedRevision: originalLink.revision })
    .expect(409);
  const cancellation = bookingPath + '/cancellation-requests';
  await send('get', bookingPath + '/verification').expect(403);
  await send('post', cancellation).expect(403);
  await send('post', cancellation + '/' + randomUUID() + '/execute').expect(
    403,
  );
  assert.deepEqual(await readBooking(), originalLink);
  assert.deepEqual(await read(controlPath), originalControl);
  assert.deepEqual(await history(), initialHistory);
  assert.deepEqual(
    await read(api('employees') + '/history?view=totals&job=' + id),
    {
      hours: 0,
      open: 0,
      unverified: 0,
    },
  );
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  console.log(
    'Weather moves preserved the follow-up, local cancellation restored editing, and a stale move kept the fake calendar link intact.',
  );
}

module.exports = { verifyLinkedBookingFollowUp };

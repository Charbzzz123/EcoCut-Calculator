const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { expect } = require('@playwright/test');

async function verifyOpportunityOutcomes({
  page,
  call,
  admin,
  origin,
  ownerToken,
  completedJob,
  company,
  otherCompany,
}) {
  const workspace = origin + '/hub/workspace/' + company;
  const api = (area, id = company) => '/' + area + '/postgres/companies/' + id;
  const entries = api('entries');
  const send = (verb, path) => call(verb, path, ownerToken);
  const client = async (id) =>
    (await send('get', api('clients') + '/' + id).expect(200)).body;
  const summary = async () =>
    (await send('get', api('dashboard')).expect(200)).body;
  const outcome = (job, target, expected) =>
    send('patch', entries + '/' + job + '/sales-status').send({
      salesStatus: target,
      expectedSalesStatus: expected,
    });
  const booking = async (id) =>
    (await send('get', entries + '/' + id + '/calendar').expect(200)).body;
  async function jobLedger(jobId) {
    const { rows } = await admin.query(
      `SELECT
        (SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM crm_crew.hours h WHERE h.company_id=$1 AND h.job_id=$2) AS hours,
        (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM crm_finance.contracts c WHERE c.company_id=$1 AND c.job_id=$2) AS contracts,
        (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM crm_finance.cash_ledger l WHERE l.company_id=$1 AND l.job_id=$2) AS ledger`,
      [company, jobId],
    );
    return rows[0];
  }
  const control = (
    await send('get', api('dashboard', otherCompany)).expect(200)
  ).body;
  const { id: oldJob, clientId } = completedJob;
  const oldClient = await client(clientId);
  const oldLedger = await jobLedger(oldJob);
  assert.equal(oldLedger.hours.length, 2);
  assert.equal(oldLedger.contracts.length, 1);
  assert.ok(oldLedger.ledger.length > 0);
  await outcome(oldJob, 'open', 'accepted').expect(409);
  await outcome(oldJob, 'not-proceeding', 'accepted').expect(409);
  await send('delete', entries + '/' + oldJob).expect(404);
  const oldBooking = await booking(oldJob);
  await send(
    'delete',
    entries +
      '/' +
      oldJob +
      '/calendar?expectedRevision=' +
      oldBooking.revision,
  ).expect(409);

  const form = {
    firstName: 'Jules',
    lastName: 'Outcomeproof',
    address: '51 Synthetic Status Road',
    phone: '4385550197',
    jobType: 'Test fence',
    jobValue: '100',
  };
  const { body: lead } = await send('post', entries)
    .set('Idempotency-Key', randomUUID())
    .send({ variant: 'warm-lead', form, hedges: {} })
    .expect(201);
  const baseline = await summary();
  const initial = await client(lead.clientId);
  assert.equal(initial.relationshipStatus, 'lead');

  const button = (name, root = page) =>
    root.getByRole('button', { name, exact: true });
  const link = (name, root = page) =>
    root.getByRole('link', { name, exact: true });
  const records = page
    .getByRole('list', { name: 'Workspace records' })
    .getByRole('listitem');
  const history = page.getByRole('region', { name: 'Client history' });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  async function openClient(name) {
    await page.goto(workspace + '/clients');
    await page.getByLabel('Search clients', { exact: true }).fill(name);
    await button('Apply filters').press('Enter');
    await button('View history', records.filter({ hasText: name })).press(
      'Enter',
    );
    await expect(history).toBeVisible();
  }
  await page.setViewportSize({ width: 320, height: 844 });
  await openClient('Outcomeproof');
  await link('Open job', history).press('Enter');
  await expect(page).toHaveURL(workspace + '/jobs?job=' + lead.id);
  const closeButton = button('Mark not proceeding');
  const confirm = page.getByRole('dialog', { name: 'Mark as not proceeding?' });
  await closeButton.press('Enter');
  await expect(confirm).toContainText('51 Synthetic Status Road');
  await button('Cancel', confirm).press('Enter');
  assert.deepEqual(await client(lead.clientId), initial);
  await closeButton.press('Enter');
  await button('Mark not proceeding', confirm).press('Enter');
  await expect(heading('Marked not proceeding')).toBeVisible();
  await expect(records).toContainText('Not proceeding');
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    320,
  );
  const inactive = await client(lead.clientId);
  assert.equal(inactive.relationshipStatus, 'inactive');
  assert.equal(inactive.history[0].entryId, lead.id);
  assert.equal(inactive.history[0].salesStatus, 'not-proceeding');
  assert.equal((await summary()).open, baseline.open - 1);
  assert.equal((await summary()).schedule, baseline.schedule);

  const closed = await send('get', entries + '/' + lead.id).expect(200);
  await outcome(lead.id, 'not-proceeding', 'open').expect(200, closed.body);
  await openClient('Outcomeproof');
  await expect(history.getByRole('listitem')).toContainText('Not proceeding');
  await link('jobs').press('Enter');
  await link('Not proceeding').press('Enter');
  await page.reload();
  await expect(link('Not proceeding')).toHaveAttribute('aria-current', 'page');
  await button(
    'Reopen opportunity',
    records.filter({ hasText: 'Outcomeproof' }),
  ).press('Enter');
  await expect(heading('Opportunity reopened')).toBeVisible();
  await expect(records).toContainText('Open opportunity');
  const reopened = await client(lead.clientId);
  assert.equal(reopened.relationshipStatus, 'lead');
  assert.deepEqual(
    reopened.history.map((row) => row.entryId),
    [lead.id],
  );
  assert.equal((await summary()).open, baseline.open);

  await send('post', entries + '/' + lead.id + '/accept').expect(200);
  await outcome(lead.id, 'not-proceeding', 'open').expect(409);
  assert.equal(
    (await client(lead.clientId)).history[0].salesStatus,
    'accepted',
  );

  await page.setViewportSize({ width: 1440, height: 844 });
  await page.goto(workspace + '/jobs?job=' + oldJob);
  await expect(records).toContainText('Completed');
  await expect(button('Mark not proceeding')).toHaveCount(0);
  await expect(button('Reopen opportunity')).toHaveCount(0);
  await openClient('Mapleproof');
  await history
    .getByText('Add opportunity for this client', { exact: true })
    .press('Enter');
  await history
    .getByLabel('Job type', { exact: true })
    .fill('Next season hedge trim');
  await history.getByLabel('Job value (CAD)', { exact: true }).fill('500');
  await button('Save opportunity', history).click();
  await expect(heading('Lead saved')).toBeVisible();
  const newJob = new URL(page.url()).searchParams.get('job');
  assert.ok(newJob && newJob !== oldJob);
  await button('Accept opportunity').press('Enter');
  await expect(heading('Opportunity accepted')).toBeVisible();
  await button('Schedule or move').press('Enter');
  const editor = page.getByRole('region', { name: 'Local booking' });
  await editor.getByLabel('Start', { exact: true }).fill('2099-06-09T10:00');
  await editor.getByLabel('End', { exact: true }).fill('2099-06-09T11:00');
  await button('Save booking', editor).click();
  await expect(heading('Booking saved')).toBeVisible();
  await page.reload();
  await expect(records).toContainText('Booked');
  assert.ok((await booking(newJob)).calendar);
  const after = await client(clientId);
  assert.equal(after.relationshipStatus, 'customer');
  assert.equal(after.history.length, oldClient.history.length + 1);
  assert.ok(
    after.history.some(
      (row) => row.entryId === newJob && row.salesStatus === 'accepted',
    ),
  );
  assert.deepEqual(
    after.history.filter((row) => row.entryId !== newJob),
    oldClient.history,
  );
  assert.deepEqual(await jobLedger(newJob), {
    hours: null,
    contracts: null,
    ledger: null,
  });
  assert.deepEqual(await jobLedger(oldJob), oldLedger);
  assert.deepEqual(
    (await send('get', api('dashboard', otherCompany)).expect(200)).body,
    control,
  );
  console.log(
    'Opportunity outcomes preserved client history. Next-season work has an independent booking and ledger.',
  );
}

module.exports = { verifyOpportunityOutcomes };

const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

// Reuse the signed owner, loopback-only routing and restricted pool of the isolation rehearsal.
async function verifyHubDispatch(page, admin, companyId, otherCompanyId) {
  async function counts() {
    const { rows } = await admin.query(
      `SELECT
        (SELECT count(*) FROM crm_entries.opportunities WHERE company_id=$2) AS other_jobs,
        (SELECT count(*) FROM crm_crew.roster WHERE company_id=$2) AS other_crew,
        (SELECT count(*) FROM crm_crew.hours WHERE company_id=$2) AS other_hours,
        (SELECT count(*) FROM crm_finance.contracts WHERE company_id=$2) AS other_contracts,
        (SELECT count(*) FROM crm_finance.cash_ledger WHERE company_id IN ($1,$2)) AS cash_entries`,
      [companyId, otherCompanyId],
    );
    return rows[0];
  }
  const before = await counts();
  const read = (path) =>
    page.evaluate(async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Read failed with ' + response.status);
      return response.json();
    }, '/api/' + path);
  const dashboard = 'dashboard/postgres/companies/' + companyId;
  const baseline = await read(dashboard);
  async function checkQueue(query, expected, jobId, included) {
    const ids = new Set();
    let cursor = '';
    do {
      const params = new URLSearchParams({ ...query, limit: '10' });
      if (cursor) params.set('after', cursor);
      const page = await read(
        'entries/postgres/companies/' + companyId + '?' + params,
      );
      for (const record of page.records) {
        assert.ok(!ids.has(record.id));
        ids.add(record.id);
        if (query.toSchedule) {
          assert.equal(record.salesStatus, 'accepted');
          assert.ok(
            !record.calendar && record.execution?.status !== 'completed',
          );
        } else assert.equal(record.salesStatus, 'open');
      }
      assert.ok(!page.nextCursor || page.nextCursor !== cursor);
      cursor = page.nextCursor;
    } while (cursor);
    assert.equal(ids.size, expected);
    assert.equal(ids.has(jobId), included);
  }
  async function checkWorkload(clientId, open, schedule) {
    const summary = await read(dashboard);
    assert.equal(summary.open, baseline.open + open);
    assert.equal(summary.schedule, baseline.schedule + schedule);
    const filter = open ? 'relationship=lead&open=1' : 'relationship=customer';
    const clients = await read(
      'clients/postgres/companies/' +
        companyId +
        '?q=Mapleproof&' +
        filter +
        (schedule ? '&schedule=1' : ''),
    );
    assert.deepEqual(
      clients.records.map((r) => r.clientId),
      [clientId],
    );
  }
  const link = (name) => page.getByRole('link', { name, exact: true });
  const button = (name, root = page) =>
    root.getByRole('button', { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  async function submit(name, suffix, method = 'POST') {
    const pending = page.waitForResponse(
      (r) =>
        r.request().method() === method &&
        new URL(r.url()).pathname.endsWith('/companies/' + companyId + suffix),
    );
    await button(name).click();
    const response = await pending;
    assert.ok(response.ok(), name + ' returned ' + response.status());
  }
  // Check committed identifiers independently of the browser's response cache.
  async function savedRecord(query, ...params) {
    const result = await admin.query(query, [companyId, ...params]);
    assert.equal(result.rowCount, 1, 'Expected one saved record');
    return result.rows[0];
  }
  await link('Workspace').click();
  await link('crew').click();
  await page.getByText('Add crew member').click();
  await field('First name').fill('Robin');
  await field('Last name').fill('Rehearsal');
  await field('Phone').fill('(514) 555-0178');
  await field('Role').fill('Crew');
  await field('Hourly rate').fill('25');
  await submit('Save crew member', '/roster');
  const worker = await savedRecord(
    `SELECT id FROM crm_crew.roster
     WHERE company_id=$1 AND legacy_record->>'fullName'=$2`,
    'Robin Rehearsal',
  );
  await link('Inventory').click();
  await button('Add equipment').click();
  await page.getByText('Advanced', { exact: true }).click();
  await expect(
    field('Assigned employee')
      .locator('option')
      .filter({ hasText: 'Robin Rehearsal' }),
  ).toHaveAttribute('value', worker.id);

  await link('Workspace').click();
  await link('jobs').click();
  const workspaceList = page.getByRole('list', { name: 'Workspace records' });
  await expect(workspaceList).toBeVisible();
  await page.getByText('Add warm lead').click();
  await field('First name').fill('Casey');
  await field('Last name').fill('Mapleproof');
  await field('Address').fill('12 Synthetic Lane');
  await field('Phone').fill('(514) 555-0179');
  await field('Job type').fill('Trim');
  await field('Job value').fill('450');
  function listResponse(section, first = true) {
    const path =
      section === 'jobs'
        ? '/entries/postgres/companies/' + companyId
        : '/employees/postgres/companies/' + companyId + '/history';
    return page.waitForResponse((r) => {
      const url = new URL(r.url());
      return (
        r.request().method() === 'GET' &&
        url.pathname.endsWith(path) &&
        !url.searchParams.has('dispatch') &&
        url.searchParams.has('after') !== first
      );
    });
  }
  await submit('Save lead', '');
  const job = await savedRecord(
    `SELECT id, client_id AS "clientId" FROM crm_entries.opportunities
     WHERE company_id=$1 AND legacy_entry->'form'->>'lastName'=$2`,
    'Mapleproof',
  );
  const row = page.getByRole('listitem').filter({ hasText: 'Mapleproof' });
  // The workspace pages by ID, so even a new lead can be on a later page.
  async function findWork(response, section = 'jobs') {
    const visited = new Set();
    for (;;) {
      const result = await response;
      assert.equal(result.status(), 200);
      // Chromium can release a prior response body during navigation. Follow
      // the rendered list and its controls instead of inspecting that body.
      await expect(workspaceList).toBeVisible();
      if (await row.count()) break;
      const cursor = new URL(result.url()).searchParams.get('after');
      assert.ok(!visited.has(cursor), 'Repeated cursor');
      visited.add(cursor);
      await expect(button('Next page')).toBeVisible();
      response = listResponse(section, false);
      await button('Next page').click();
    }
    await expect(row).toHaveCount(1);
  }
  await expect(page.getByRole('heading', { name: 'Lead saved' })).toBeVisible();
  await expect(row).toHaveCount(1);
  assert.equal(new URL(page.url()).searchParams.get('job'), job.id);
  await checkWorkload(job.clientId, 1, 0);
  await checkQueue({ salesStatus: 'open' }, baseline.open + 1, job.id, true);
  await expect(button('Assign crew', row)).toHaveCount(0);
  await button('Accept opportunity', row).click();
  await expect(button('Schedule or move', row)).toBeVisible();
  await checkWorkload(job.clientId, 0, 1);
  await checkQueue({ salesStatus: 'open' }, baseline.open, job.id, false);
  await checkQueue({ toSchedule: '1' }, baseline.schedule + 1, job.id, true);
  await link('Dashboard').click();
  const toSchedule = listResponse('jobs');
  await page.getByRole('link', { name: /To schedule/ }).click();
  await findWork(toSchedule);
  await expect(link('To schedule')).toHaveAttribute('aria-current', 'page');
  await expect(button('Assign crew', row)).toHaveCount(0);
  const calendar = '/' + job.id + '/calendar';
  const edit = button('Schedule or move', row);
  const start = field('Start');
  const end = field('End');
  const utcSlot = (minutes) => {
    const ms = Math.floor(Date.now() / 60000) * 60000 + minutes * 60000;
    return [ms, ms + 3600000].map((t) =>
      new Date(t).toISOString().slice(0, 16),
    );
  };
  const near = utcSlot(10),
    later = utcSlot(30 * 1440);
  const simulateElapsedTime = async (minutes) => {
    const [start, end] = utcSlot(minutes).map((t) =>
      new Date(t + 'Z').toISOString(),
    );
    await admin.query(
      'UPDATE crm_entries.jobs SET calendar=$3 WHERE company_id=$1 AND opportunity_id=$2',
      [companyId, job.id, { start, end }],
    );
    return start;
  };
  for (const [i, slot] of [near, later, near].entries()) {
    await edit.click();
    const editor = page.getByRole('region', { name: 'Local booking' });
    await expect(editor).toContainText('Mapleproof');
    await expect(editor).toContainText('12 Synthetic Lane');
    if (i) await expect(start).toHaveValue((i === 1 ? near : later)[0]);
    await start.fill(slot[0]);
    await end.fill(slot[1]);
    await submit('Save booking', calendar, i ? 'PATCH' : 'PUT');
    await expect(
      page.getByRole('region', { name: 'Local booking' }),
    ).toHaveCount(0);
    await expect(row).toContainText('UTC');
    await checkWorkload(job.clientId, 0, 0);
    if (!i)
      await checkQueue({ toSchedule: '1' }, baseline.schedule, job.id, false);
    if (i === 1) {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(button('Assign crew', row)).toHaveCount(0);
      await button('Move to today', row).click();
      await expect(editor).toContainText('Current booking');
      const rejection = await page.evaluate(
        async ({ companyId, job, worker, later }) =>
          (
            await fetch(
              '/api/employees/postgres/companies/' +
                companyId +
                '/assignments/start-next-job',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  jobLabel: 'Mapleproof',
                  address: '12 Synthetic Lane',
                  scheduledStart: new Date(later[0] + 'Z').toISOString(),
                  scheduledEnd: new Date(later[1] + 'Z').toISOString(),
                  employeeIds: [worker.id],
                  jobEntryId: job.id,
                  expectedBookingRevision: '2',
                  confirmEarlyStart: true,
                  startImmediately: true,
                }),
              },
            )
          ).status,
        { companyId, job, worker, later },
      );
      assert.equal(rejection, 409);
      await expect(button('Start job')).toHaveCount(0);
      await button(
        'Cancel',
        page.getByRole('region', { name: 'Local booking' }),
      ).click();
    }
  }
  const missed = await simulateElapsedTime(-120);
  const unreviewed = await page.evaluate(
    async ({ path, near }) => {
      const { revision } = await (await fetch(path)).json();
      return (
        await fetch(path, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedRevision: revision,
            start: new Date(near[0] + 'Z').toISOString(),
            end: new Date(near[1] + 'Z').toISOString(),
          }),
        })
      ).status;
    },
    { path: '/api/entries/postgres/companies/' + companyId + calendar, near },
  );
  assert.equal(unreviewed, 409);
  await link('Dashboard').click();
  await link('Next up').click();
  await page.getByRole('button', { name: /^Missed/ }).click();
  await field('Client, service or address').fill('Mapleproof');
  await expect(row).toContainText('Missed');
  await expect(button('Assign crew', row)).toHaveCount(0);
  await button('Move to today', row).click();
  await start.fill(near[0]);
  await end.fill(near[1]);
  await submit('Save booking', calendar, 'PATCH');
  await expect(
    page.getByRole('heading', { name: 'Booking saved' }),
  ).toBeVisible();
  await simulateElapsedTime(-10);
  await row.getByRole('link', { name: 'Contract and payments' }).click();
  const contract = page.getByRole('region', { name: 'Contract details' });
  await expect(contract).toContainText('Mapleproof');
  await field('Agreed amount (CAD)').fill('450');
  await button('Confirm contract').click();
  await expect(contract).toContainText('Outstanding');
  const back = listResponse('jobs');
  await link('Workspace jobs').click();
  await findWork(back);
  await expect(row.getByRole('link')).toHaveAttribute(
    'href',
    '/hub/workspace/' +
      companyId +
      '/finance?job=' +
      encodeURIComponent(job.id),
  );
  await button('Assign crew', row).click();
  await expect(button('Start job')).toBeDisabled();
  await field('Robin Rehearsal').check();
  await expect(field('Company')).toHaveValue(companyId);
  await field('Company').selectOption(otherCompanyId);
  await expect(link('jobs')).toHaveAttribute(
    'href',
    '/hub/workspace/' + otherCompanyId + '/jobs',
  );
  await expect(workspaceList).toBeVisible();
  await expect(field('Company')).toHaveValue(otherCompanyId);
  await expect(page.getByText(/Mapleproof|Robin Rehearsal/)).toHaveCount(0);
  const reloaded = listResponse('jobs');
  await field('Company').selectOption(companyId);
  await findWork(reloaded);
  await expect(field('Company')).toHaveValue(companyId);
  await button('Assign crew', row).click();
  await field('Robin Rehearsal').check();
  // Simulate another editor without refreshing the dispatcher's open form.
  const moveElsewhere = async (slot) => {
    const path = '/api/entries/postgres/companies/' + companyId + calendar;
    const status = await page.evaluate(
      async ({ path, slot }) => {
        const { revision, calendar } = await (await fetch(path)).json();
        const response = await fetch(path, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedRevision: revision,
            reviewedStart: calendar.start,
            start: new Date(slot[0] + 'Z').toISOString(),
            end: new Date(slot[1] + 'Z').toISOString(),
          }),
        });
        return response.status;
      },
      { path, slot },
    );
    assert.equal(status, 200);
  };
  await moveElsewhere(later);
  const stale = page.waitForResponse((r) =>
    r.url().endsWith('/assignments/start-next-job'),
  );
  await button('Start job').click();
  assert.equal((await stale).status(), 409);
  await expect(page.getByRole('alert')).toContainText(
    'Review the latest booking',
  );
  await expect(button('Move to today', row)).toBeVisible();
  await moveElsewhere(near);
  await simulateElapsedTime(-10);
  await link('runs').click();
  await expect(link('runs')).toHaveAttribute('aria-current', 'page');
  const fresh = listResponse('jobs');
  await link('jobs').click();
  await findWork(fresh);
  await button('Assign crew', row).click();
  await field('Robin Rehearsal').check();
  const pendingHours = await admin.query(
    'SELECT 1 FROM crm_crew.hours WHERE company_id=$1 AND (job_id=$2 OR employee_id=$3)',
    [companyId, job.id, worker.id],
  );
  assert.equal(pendingHours.rowCount, 0);
  assert.deepEqual(await counts(), before);
  await submit('Start job', '/assignments/start-next-job');
  await expect(button('Start job')).toHaveCount(0);
  const history = await savedRecord(
    'SELECT id, employee_id FROM crm_crew.history WHERE company_id=$1 AND job_id=$2',
    job.id,
  );
  assert.equal(history.employee_id, worker.id);
  const runs = listResponse('runs');
  await link('runs').click();
  await expect(link('runs')).toHaveAttribute('aria-current', 'page');
  await findWork(runs, 'runs');
  await button('Finish job', row).click();
  await field('Note').fill('Synthetic finish');
  await submit('Confirm', '/history/' + history.id + '/end');
  await expect(button('Confirm')).toHaveCount(0);
  const completed = listResponse('jobs');
  await link('jobs').click();
  await expect(link('jobs')).toHaveAttribute('aria-current', 'page');
  await findWork(completed);
  await expect(button('Assign crew', row)).toHaveCount(0);
  await expect(edit).toHaveCount(0);
  await row.getByRole('link').click();
  await expect(
    contract.locator('div').filter({ hasText: 'Outstanding' }),
  ).toContainText('450.00');
  const { rows } = await admin.query(
    `
    SELECT o.client_id, j.calendar_revision,j.booking_history, j.execution->>'status' AS state,
      h.id, h.employee_id, h.status, t.hours=h.hours_worked AS reconciled,
      c.agreed_cents, x.id AS change
    FROM crm_entries.opportunities o
    JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
    JOIN crm_crew.history h ON (h.company_id,h.job_id)=(o.company_id,o.id)
    JOIN crm_crew.hours t ON (t.company_id,t.job_id,t.employee_id,t.history_id,t.id)=
      (h.company_id,h.job_id,h.employee_id,h.id,h.linked_hours_id)
    JOIN crm_finance.contracts c ON (c.company_id,c.job_id)=(o.company_id,o.id)
    LEFT JOIN crm_finance.changes x ON (x.company_id,x.contract_id)=(c.company_id,c.id)
    WHERE o.company_id=$1 AND o.id=$2`,
    [companyId, job.id],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].client_id, job.clientId);
  assert.equal(Number(rows[0].calendar_revision), 9);
  assert.equal(rows[0].booking_history.length, 5);
  assert.equal(rows[0].booking_history[2].start, missed);
  assert.equal(rows[0].state, 'completed');
  assert.equal(rows[0].id, history.id);
  assert.equal(rows[0].employee_id, worker.id);
  assert.equal(rows[0].status, 'completed');
  assert.equal(rows[0].reconciled, true);
  assert.equal(Number(rows[0].agreed_cents), 45000);
  assert.equal(rows[0].change, null);
  await checkWorkload(job.clientId, 0, 0);
  assert.deepEqual(await counts(), before);
}
module.exports = { verifyHubDispatch };

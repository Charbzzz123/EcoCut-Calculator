const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');
const { verifyCrewWriteSwitch } = require('./verify-crew-write-switch.cjs');
const { verifyStaleCrewFinish } = require('./verify-stale-crew-finish.cjs');

// Reuse the signed owner, loopback-only routing and restricted pool of the isolation rehearsal.
async function verifyHubDispatch(
  page,
  admin,
  companyId,
  otherCompanyId,
  ownerToken,
) {
  async function counts() {
    const { rows } = await admin.query(
      `SELECT
        (SELECT count(*) FROM crm_entries.opportunities WHERE company_id=$2) AS other_jobs,
        (SELECT count(*) FROM crm_crew.roster WHERE company_id=$2) AS other_crew,
        (SELECT count(*) FROM crm_crew.assignments WHERE company_id=$2) AS other_assignments,
        (SELECT count(*) FROM crm_crew.history WHERE company_id=$2) AS other_history,
        (SELECT count(*) FROM crm_crew.hours WHERE company_id=$2) AS other_hours,
        (SELECT count(*) FROM crm_finance.contracts WHERE company_id=$2) AS other_contracts,
        (SELECT count(*) FROM crm_finance.cash_ledger WHERE company_id=$2) AS other_ledger,
        (SELECT count(*) FROM crm_finance.bills WHERE company_id=$2) AS other_bills,
        (SELECT count(*) FROM crm_inventory.stock_movements WHERE company_id=$2) AS other_stock,
        (SELECT count(*) FROM crm_entries.follow_up_events WHERE company_id=$2) AS other_actions,
        (SELECT count(*) FROM crm_finance.cash_ledger WHERE company_id=$1) AS cash_entries`,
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
  await field('First name').fill(' robin ');
  await field('Last name').fill('REHEARSAL');
  await field('Phone').fill('5145550178');
  await field('Role').fill('Crew');
  await field('Hourly rate').fill('25');
  await button('Save crew member').click();
  await expect(page.getByRole('alert')).toContainText('already exists');
  await field('First name').fill('Lee');
  await field('Last name').fill('Rehearsal');
  await field('Phone').fill('5145550177');
  await submit('Save crew member', '/roster');
  const lee = await savedRecord(
    "SELECT id FROM crm_crew.roster WHERE company_id=$1 AND legacy_record->>'fullName'=$2",
    'Lee Rehearsal',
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
  // One next action follows the opportunity through acceptance and scheduling.
  const card = page.getByRole('article').filter({ hasText: 'Mapleproof' });
  async function findAction() {
    const more = button('Load more opportunities');
    await expect(button('Refresh')).toBeEnabled();
    while (!(await card.count()) && (await more.count())) {
      const count = await page.getByRole('article').count();
      await more.click();
      await expect(button('Refresh')).toBeEnabled();
      assert.ok((await page.getByRole('article').count()) > count);
    }
    await expect(card).toHaveCount(1);
  }
  async function followUps() {
    await link('Follow-ups').click();
    await findAction();
  }
  async function backToJob() {
    await card.getByRole('link', { name: 'View in Jobs' }).click();
    await expect(row).toHaveCount(1);
    assert.equal(new URL(page.url()).searchParams.get('job'), job.id);
  }
  async function saveAction(date) {
    await field('Due date').fill(date);
    await button('Save', card).click();
    await expect(button('Refresh')).toBeEnabled();
    await findAction();
    await expect(card).toContainText('Confirm visit · Due ' + date);
  }
  await followUps();
  await button('Set next action', card).click();
  await field('Next action').fill('Confirm visit');
  const today = await page.evaluate(() =>
    new Date().toLocaleDateString('sv-SE'),
  );
  await saveAction('2020-01-01');
  await button('Overdue').click();
  await expect(card).toBeVisible();
  await button('Queue').click();
  await button('Reschedule', card).click();
  await saveAction(today);
  await button('Overdue').click();
  await expect(card).toHaveCount(0);
  await button('Due today').click();
  await backToJob();
  await button('Accept opportunity', row).click();
  await expect(button('Schedule or move', row)).toBeVisible();
  await checkWorkload(job.clientId, 0, 1);
  await checkQueue({ salesStatus: 'open' }, baseline.open, job.id, false);
  await checkQueue({ toSchedule: '1' }, baseline.schedule + 1, job.id, true);
  await followUps();
  await expect(card).toContainText('accepted');
  await expect(button('Reschedule', card)).toBeVisible();
  await backToJob();

  async function clientJobHistory() {
    await link('clients').press('Enter');
    await field('Search clients').fill('Mapleproof');
    const filtered = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname.endsWith('/clients/postgres/companies/' + companyId) &&
        url.searchParams.get('q') === 'Mapleproof'
      );
    });
    await button('Apply filters').click();
    assert.equal((await filtered).status(), 200);
    await expect(
      page.getByRole('status').filter({ hasText: '1 matching clients' }),
    ).toBeVisible();
    const client = workspaceList
      .getByRole('listitem')
      .filter({ hasText: 'Mapleproof' });
    await button('View history', client).press('Enter');
    const history = page.getByRole('region', { name: 'Client history' });
    await expect(history.getByRole('heading', { level: 3 })).toBeFocused();
    const visit = history
      .getByRole('listitem')
      .filter({ hasText: 'Mapleproof' });
    await expect(visit).toContainText('12 Synthetic Lane');
    return visit;
  }
  const bookedHistory = await clientJobHistory();
  await bookedHistory.getByRole('link', { name: 'Open job' }).press('Enter');
  await expect(page).toHaveURL(new RegExp('/jobs\\?job=' + job.id));
  await expect(button('Schedule or move', row)).toBeVisible();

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
      const delayedVisit = await clientJobHistory();
      await delayedVisit.getByRole('link', { name: 'Open job' }).press('Enter');
      await expect(page).toHaveURL(new RegExp('/jobs\\?job=' + job.id));
    }
  }
  await followUps();
  await button('Review follow-up', card).click();
  await expect(button('Save', card)).toHaveCount(0);
  await button('Mark complete', card).click();
  await expect(button('Refresh')).toBeEnabled();
  await expect(card).toHaveCount(0);
  await button('History').click();
  await findAction();
  await button('View history', card).click();
  await expect(card.locator('.history p')).toHaveText([
    /complete · Confirm visit/,
    /reschedule · Confirm visit/,
    /create · Confirm visit/,
  ]);
  await backToJob();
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
  await field('Lee Rehearsal').check();
  await button(
    'Cancel',
    page.getByRole('region', { name: 'Start job' }),
  ).click();
  await button('Assign crew', row).click();
  await expect(field('Robin Rehearsal')).not.toBeChecked();
  await field('Robin Rehearsal').check();
  await field('Lee Rehearsal').check();
  const pendingHours = await admin.query(
    'SELECT 1 FROM crm_crew.hours WHERE company_id=$1 AND (job_id=$2 OR employee_id=$3)',
    [companyId, job.id, worker.id],
  );
  assert.equal(pendingHours.rowCount, 0);
  assert.deepEqual(await counts(), before);
  const review = 'employees/postgres/companies/' + companyId + '/history?view=';
  const totals = () =>
    read(review + 'totals&job=' + encodeURIComponent(job.id));
  await page.setViewportSize({ width: 1440, height: 844 });
  const payload = await verifyCrewWriteSwitch({
    page, companyId, otherCompanyId, ownerToken, jobId: job.id, counts, totals,
    endpoint: '/assignments/start-next-job', action: button('Start job'), loseReply: false,
    blockedAction: button('Assign crew', row),
    expectedBefore: { hours: 0, open: 0, unverified: 0 },
    expectedAfter: { hours: 0, open: 2, unverified: 0 },
  });
  const blocked = await page.evaluate(
    async ({ companyId, calendar, payload, later }) => {
      const path = '/api/entries/postgres/companies/' + companyId + calendar;
      const write = async (url, method, body) =>
        (
          await fetch(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
        ).status;
      const revision = payload.expectedBookingRevision;
      return [
        await write(
          '/api/employees/postgres/companies/' +
            companyId +
            '/assignments/start-next-job',
          'POST',
          payload,
        ),
        await write(path, 'PATCH', {
          expectedRevision: revision,
          reviewedStart: payload.scheduledStart,
          start: new Date(later[0] + 'Z').toISOString(),
          end: new Date(later[1] + 'Z').toISOString(),
        }),
        await write(path + '?expectedRevision=' + revision, 'DELETE'),
        await write(path.replace(/\/calendar$/, '/sales-status'), 'PATCH', {
          salesStatus: 'open', expectedSalesStatus: 'accepted',
        }),
        await write(path.replace(/\/calendar$/, ''), 'DELETE'),
      ];
    },
    { companyId, calendar, payload, later },
  );
  assert.deepEqual(blocked, [409, 409, 409, 409, 404]);
  await expect(button('Start job')).toHaveCount(0);
  const history = await savedRecord(
    'SELECT id,assignment_id FROM crm_crew.history WHERE company_id=$1 AND job_id=$2 AND employee_id=$3',
    job.id,
    worker.id,
  );
  const second = await savedRecord(
    'SELECT id,assignment_id FROM crm_crew.history WHERE company_id=$1 AND job_id=$2 AND employee_id=$3',
    job.id,
    lee.id,
  );
  assert.equal(history.assignment_id, second.assignment_id);
  assert.deepEqual(await totals(), { hours: 0, open: 2, unverified: 0 });
  assert.deepEqual(
    await read(
      'employees/postgres/companies/' +
        otherCompanyId +
        '/history?view=totals&job=' +
        encodeURIComponent(job.id),
    ),
    { hours: 0, open: 0, unverified: 0 },
  );
  const active = await read(
    review + 'runs&limit=1&job=' + encodeURIComponent(job.id),
  );
  assert.equal(active.records.length, 1);
  assert.equal(active.records[0].members.length, 2);
  await page.setViewportSize({ width: 320, height: 844 });
  const runningHistory = await clientJobHistory();
  await expect(runningHistory).toContainText('In progress');
  await runningHistory
    .getByRole('link', { name: 'View crew and hours' })
    .press('Enter');
  await expect(link('runs')).toHaveAttribute('aria-current', 'page');
  await expect(workspaceList.getByRole('listitem')).toHaveCount(1);
  await expect(page).toHaveURL(new RegExp('/runs\\?job=' + job.id));
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await expect(row).toContainText('2 on the clock');
  await verifyStaleCrewFinish({
    page, ownerToken, activeIds: [history.id, second.id], totals, counts,
    readClocks: async () => (
      await admin.query(
        'SELECT * FROM crm_crew.history WHERE company_id=$1 AND job_id=$2 ORDER BY id',
        [companyId, job.id],
      )
    ).rows,
    changeCrew: async () => {
      await button('Clock out Robin Rehearsal early', row).click();
      await expect(button('Confirm')).toBeDisabled();
      await expect(
        page.getByRole('region', { name: 'Finish crew work' }),
      ).toContainText('12 Synthetic Lane');
      await field('Note').fill('Synthetic early exit');
      await verifyCrewWriteSwitch({
        page, companyId, otherCompanyId, ownerToken, jobId: job.id, counts, totals,
        endpoint: '/history/' + history.id + '/clock-out', action: button('Confirm'), loseReply: true,
        blockedAction: button('Finish job', row),
        expectedBefore: { hours: 0, open: 2, unverified: 0 },
        expectedAfter: { hours: 0.25, open: 1, unverified: 0 },
      });
    },
  });
  await expect(row).toContainText('1 on the clock');
  await expect(row).toContainText('Synthetic early exit');
  const staleFinish = () =>
    page.evaluate(
      async ({ companyId, ids }) =>
        (
          await fetch(
            '/api/employees/postgres/companies/' +
              companyId +
              '/history/' +
              ids[1] +
              '/end',
            {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ activeIds: ids }),
            },
          )
        ).status,
      { companyId, ids: [history.id, second.id] },
    );
  assert.deepEqual(await totals(), { hours: 0.25, open: 1, unverified: 0 });
  const running = await savedRecord(
    "SELECT execution->>'status' AS state FROM crm_entries.jobs WHERE company_id=$1 AND opportunity_id=$2",
    job.id,
  );
  assert.equal(running.state, 'running');
  await row.getByRole('link', { name: 'Contract and payments' }).click();
  const labor = page.getByRole('region', { name: 'Recorded crew hours' });
  await expect(labor).toContainText('0.25 person-hours recorded');
  await expect(contract.getByRole('heading', { level: 2 })).toBeFocused();
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  const clientHistory = async () =>
    (
      await read('clients/postgres/companies/' + companyId + '/' + job.clientId)
    ).history.find((h) => h.entryId === job.id);
  assert.equal((await clientHistory()).execution.status, 'running');
  await link('View crew and hours').click();
  await expect(workspaceList.getByRole('listitem')).toHaveCount(1);
  await button('Finish job', row).click();
  const panel = page.getByRole('region', { name: 'Finish crew work' });
  await expect(panel).toContainText('Lee Rehearsal');
  await expect(panel).not.toContainText('Robin Rehearsal');
  await field('Note').fill('Synthetic finish');
  const finishPath =
    '/api/employees/postgres/companies/' +
    companyId +
    '/history/' +
    second.id +
    '/end';
  let finishStatus;
  await page.route(
    '**' + finishPath,
    async (route) => {
      const response = await route.fetch({
        headers: {
          ...route.request().headers(),
          authorization: 'Bearer ' + ownerToken,
        },
      });
      finishStatus = response.status();
      await route.abort('failed');
    },
    { times: 1 },
  );
  await button('Confirm').click();
  await expect(page.getByRole('alert')).toContainText(
    'Check the refreshed hours before retrying',
  );
  assert.ok(finishStatus >= 200 && finishStatus < 300);
  await expect(button('Confirm')).toHaveCount(0);
  await expect(button('Finish job', row)).toHaveCount(0);
  await expect(row).toContainText('0.5 person-hours recorded');
  assert.equal(await staleFinish(), 409);
  assert.deepEqual(await totals(), { hours: 0.5, open: 0, unverified: 0 });
  const finished = (await clientHistory()).execution;
  assert.equal(finished.status, 'completed');
  assert.equal(finished.totalHours, 0.5);
  const report = await read(
    'employees/postgres/companies/' +
      companyId +
      '/reporting/lifecycle?employeeIds=' +
      [worker.id, lee.id].join(','),
  );
  assert.equal(report.perEmployee.length, 2);
  assert.equal(report.totals.totalTracked, 2);
  assert.equal(report.totals.completedOnTime + report.totals.completedLate, 2);
  const roster = await read(
    'employees/postgres/companies/' + companyId + '/readiness',
  );
  for (const id of [worker.id, lee.id]) {
    const ready = roster.find((person) => person.employeeId === id);
    assert.equal(ready.completedHours, 0.25);
    assert.equal(ready.readinessState, 'available');
  }
  await page.reload();
  await expect(row).toContainText('0.5 person-hours recorded');
  await expect(row).toContainText('elapsed');
  // A broken clock link must be flagged, never silently counted as closed labor.
  const altered = await admin.query(
    'UPDATE crm_crew.hours SET hours=2 WHERE company_id=$1 AND history_id=$2',
    [companyId, history.id],
  );
  assert.equal(altered.rowCount, 1);
  try {
    assert.deepEqual(await totals(), { hours: 0.25, open: 0, unverified: 1 });
  } finally {
    await admin.query(
      'UPDATE crm_crew.hours SET hours=0.25 WHERE company_id=$1 AND history_id=$2',
      [companyId, history.id],
    );
  }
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
  await expect(labor).toContainText('0.5 person-hours recorded');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].client_id, job.clientId);
  assert.equal(Number(rows[0].calendar_revision), 9);
  assert.equal(rows[0].booking_history.length, 5);
  assert.equal(rows[0].booking_history[2].start, missed);
  assert.equal(rows[0].state, 'completed');
  assert.deepEqual(
    new Set(rows.map((r) => r.id)),
    new Set([history.id, second.id]),
  );
  assert.deepEqual(
    new Set(rows.map((r) => r.employee_id)),
    new Set([worker.id, lee.id]),
  );
  assert.ok(rows.every((r) => r.status === 'completed' && r.reconciled));
  assert.equal(Number(rows[0].agreed_cents), 45000);
  assert.equal(rows[0].change, null);
  await checkWorkload(job.clientId, 0, 0);
  assert.deepEqual(await counts(), before);
  await require('./verify-job-finance.cjs').verifyJobFinance(
    page,
    read,
    companyId,
    job.id,
    ownerToken,
    otherCompanyId,
  );
  const after = await counts();
  // Receipts, duplicate and reversal, refund, supplier payment, transfer legs and shortage.
  assert.equal(Number(after.cash_entries) - Number(before.cash_entries), 9);
  assert.deepEqual({ ...after, cash_entries: before.cash_entries }, before);
  return job;
}
module.exports = { verifyHubDispatch };

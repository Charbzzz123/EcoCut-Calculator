const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { expect } = require('@playwright/test');

async function verifyDispatchZonesAndCrews({
  browser,
  call,
  admin,
  origin,
  ownerToken,
  company,
  otherCompany,
}) {
  const api = (area, id = company) => '/' + area + '/postgres/companies/' + id;
  const send = (method, path) => call(method, path, ownerToken);
  const workspace = (id) => origin + '/hub/workspace/' + id;
  const startPath = '/api' + api('employees') + '/assignments/start-next-job';
  let plannerTime = '2099-06-08T22:00:00.000Z';
  const context = await browser.newContext({
    timezoneId: 'Europe/Paris',
    viewport: { width: 390, height: 844 },
  });
  const entries = '/api/entries/postgres/companies/';
  const settings = (id) => api('dashboard', id) + '/retention/settings';

  async function setupTab() {
    const tab = await context.newPage();
    await tab.goto(origin + '/hub');
    await tab
      .getByRole('button', { name: 'Sign in', exact: true })
      .press('Enter');
    await expect(
      tab.getByRole('link', { name: 'Open workspace' }).first(),
    ).toBeVisible();
    return tab;
  }

  const job = async (id, label, booking) => {
    const { body } = await send('post', api('entries', id))
      .set('Idempotency-Key', randomUUID())
      .send({
        variant: 'customer',
        form: {
          firstName: label,
          lastName: 'Timezoneproof',
          address: label + ' Synthetic Lane',
          email:
            label.toLowerCase().replaceAll(' ', '-') +
            '-' +
            id.slice(-3) +
            '@example.test',
          jobType: 'Trim',
          jobValue: '120',
        },
        hedges: {},
      })
      .expect(201);
    await send('put', api('entries', id) + '/' + body.id + '/calendar')
      .send({ expectedRevision: '0', ...booking })
      .expect(200);
    return body.id;
  };
  const button = (tab, name) => tab.getByRole('button', { name, exact: true });
  const row = (tab, text) =>
    tab
      .getByRole('list', { name: 'Workspace records' })
      .getByRole('listitem')
      .filter({ hasText: text });
  const withoutChanges = async (id) =>
    (
      await admin.query(
        `SELECT (SELECT count(*) FROM crm_crew.assignments WHERE company_id=$1) AS assignments,
         (SELECT count(*) FROM crm_crew.history WHERE company_id=$1) AS history,
         (SELECT count(*) FROM crm_crew.hours WHERE company_id=$1) AS hours`,
        [id],
      )
    ).rows[0];
  const revision = async (id) =>
    (
      await admin.query(
        'SELECT coalesce(max(revision),0)::int AS revision FROM crm_entries.inactivity_settings WHERE company_id=$1',
        [id],
      )
    ).rows[0].revision;

  try {
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const headers = {
        ...request.headers(),
        authorization: 'Bearer ' + ownerToken,
      };
      if (
        plannerTime &&
        url.pathname.startsWith(entries) &&
        url.searchParams.has('dispatch')
      ) {
        const response = await route.fetch({ headers });
        return route.fulfill({
          response,
          json: { ...(await response.json()), now: plannerTime },
        });
      }
      return route.continue({ headers });
    });
    for (const [id, timeZone] of [
      [company, 'America/Toronto'],
      [otherCompany, 'Asia/Tokyo'],
    ]) {
      await send('post', settings(id))
        .send({
          requestId: randomUUID(),
          revision: await revision(id),
          months: null,
          timeZone,
        })
        .expect(200);
      const dayIn = new Intl.DateTimeFormat('sv-SE', { timeZone });
      const before = dayIn.format(new Date());
      const { body: followUps } = await send('get', api('follow-ups', id) + '?limit=1').expect(200);
      const after = dayIn.format(new Date());
      assert.equal(followUps.timeZone, timeZone);
      assert.ok([before, after].includes(followUps.today));
      await job(id, 'Zone late', {
        start: '2099-06-09T05:00:00.000Z',
        end: '2099-06-09T06:00:00.000Z',
      });
      await job(id, 'Zone current', {
        start: '2099-06-08T21:45:00.000Z',
        end: '2099-06-08T22:30:00.000Z',
      });
    }
    const page = await setupTab();
    const list = page.getByRole('list', { name: 'Workspace records' });
    for (const [id, zone, phase, day] of [
      [company, 'America/Toronto', 'Upcoming', '2099-06-08'],
      [otherCompany, 'Asia/Tokyo', 'Later today', '2099-06-09'],
    ]) {
      await page.goto(workspace(id) + '/home');
      await page
        .getByRole('link', { name: 'Next up', exact: true })
        .press('Enter');
      const search = page.getByLabel('Client, service or address', {
        exact: true,
      });
      await search.fill('Timezoneproof');
      await expect(list.getByRole('listitem')).toHaveCount(2);
      await expect(list.getByRole('listitem').first()).toContainText(
        'Zone current',
      );
      await expect(row(page, 'Zone current')).toContainText('Due now');
      await expect(row(page, 'Zone late')).toContainText(phase);
      await expect(row(page, 'Zone late')).toContainText(zone);
      await page.getByLabel('Booking date', { exact: true }).fill(day);
      await expect(row(page, 'Zone current')).toBeVisible();
      await expect(row(page, 'Zone late')).toHaveCount(
        day === '2099-06-08' ? 0 : 1,
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        390,
      );
    }

    const crew = async (name, phone) =>
      (
        await send('post', api('employees') + '/roster')
          .send({
            firstName: name,
            lastName: 'Parallelproof',
            phone,
            role: 'Crew',
            hourlyRate: 25,
          })
          .expect(201)
      ).body;
    const control = await withoutChanges(otherCompany);
    const shiftPage = await setupTab();
    try {
      await require('./verify-shift-boundaries.cjs').verifyShiftBoundaries({
        page: shiftPage,
        openJob: (id) => shiftPage.goto(workspace(company) + '/jobs?job=' + id),
        job: (booking) => job(company, 'Overnight boundary', booking),
        crew,
        api,
        send,
        setPlannerTime: (value) => {
          plannerTime = value;
        },
      });
    } finally {
      await shiftPage.close();
    }
    plannerTime = null;
    const t = Math.floor(Date.now() / 60000) * 60000;
    const utc = (minutes) => new Date(t + minutes * 60000).toISOString();
    const ordinary = { start: utc(60), end: utc(120) };
    const due = { start: utc(-10), end: utc(50) };
    const firstJob = await job(company, 'Parallel north', ordinary);
    const secondJob = await job(company, 'Parallel south', ordinary);
    await admin.query(
      'UPDATE crm_entries.jobs SET calendar=$3 WHERE company_id=$1 AND opportunity_id=ANY($2::text[])',
      [company, [firstJob, secondJob], due],
    );
    const alex = await crew('Ari', '(438) 555-0181');
    const bee = await crew('Bo', '(438) 555-0182');
    const otherTab = await setupTab();
    await page.setViewportSize({ width: 1440, height: 844 });
    async function review(tab, id) {
      await tab.goto(workspace(company) + '/jobs?job=' + id);
      await button(tab, 'Assign crew').press('Enter');
    }
    const worker = (tab, name) =>
      tab.getByRole('checkbox', { name: new RegExp(name) });
    await review(page, firstJob);
    await worker(page, 'Ari Parallelproof').check();
    await review(otherTab, secondJob);
    await worker(otherTab, 'Ari Parallelproof').check();
    async function submit(tab) {
      const posted = tab.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === startPath &&
          r.request().method() === 'POST',
      );
      await button(tab, 'Start job').click();
      return posted;
    }
    assert.equal((await submit(page)).status(), 201);
    const denied = await submit(otherTab);
    assert.equal(denied.status(), 409, await denied.text());
    await expect(otherTab.getByRole('alert')).toContainText(
      'Ari Parallelproof',
    );
    await expect(otherTab.getByRole('alert')).toContainText(
      'Parallel north Synthetic Lane',
    );
    assert.equal(
      (
        await admin.query(
          'SELECT count(*)::int AS n FROM crm_crew.assignments WHERE company_id=$1 AND job_id=$2',
          [company, secondJob],
        )
      ).rows[0].n,
      0,
    );
    await button(otherTab, 'Assign crew').press('Enter');
    await expect(worker(otherTab, 'Ari Parallelproof')).toBeDisabled();
    await worker(otherTab, 'Bo Parallelproof').check();
    assert.equal((await submit(otherTab)).status(), 201);
    const { rows } = await admin.query(
      `SELECT job_id,employee_id,status,legacy_record->>'runStartedAt' AS "startedAt"
       FROM crm_crew.history WHERE company_id=$1 AND job_id=ANY($2::text[])`,
      [company, [firstJob, secondJob]],
    );
    assert.equal(rows.length, 2);
    assert.deepEqual(
      new Map(rows.map((r) => [r.job_id, r.employee_id])),
      new Map([
        [firstJob, alex.id],
        [secondJob, bee.id],
      ]),
    );
    assert.ok(rows.every((r) => r.status === 'scheduled' && r.startedAt));
    for (const id of [firstJob, secondJob]) {
      const { body: totals } = await send(
        'get',
        api('employees') + '/history?view=totals&job=' + id,
      ).expect(200);
      assert.deepEqual(totals, { hours: 0, open: 1, unverified: 0 });
    }
    await otherTab
      .getByRole('link', { name: 'runs', exact: true })
      .press('Enter');
    await expect(row(otherTab, 'Parallel north')).toContainText(
      'Ari Parallelproof',
    );
    await expect(row(otherTab, 'Parallel south')).toContainText(
      'Bo Parallelproof',
    );
    assert.deepEqual(await withoutChanges(otherCompany), control);
    console.log(
      'Dispatch used company dates, and two jobs started with separate crews after rejecting a stale overlapping start.',
    );
  } finally {
    await context.close();
  }
}

module.exports = { verifyDispatchZonesAndCrews };

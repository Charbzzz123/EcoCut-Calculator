const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { expect } = require('@playwright/test');

async function verifyCallbackHandoff({
  page,
  browser,
  origin,
  scope,
  headers,
  admin,
}) {
  const company = scope.companyId;
  const api = origin + '/api/';
  const base = api + 'retention/postgres/companies/' + company;
  const entries = api + 'entries/postgres/companies/' + company;
  const dashboard = api + 'dashboard/postgres/companies/' + company;
  const workspace = origin + '/hub/workspace/' + company;
  const button = (name) => page.getByRole('button', { name, exact: true });
  const field = (name) => page.getByLabel(name, { exact: true });
  const get = async (url) => {
    const res = await page.request.get(url, { headers });
    assert.equal(res.status(), 200);
    return res.json();
  };
  async function write(url, data, status = 200, method = 'POST') {
    const res = await page.request.fetch(url, {
      method,
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      data,
    });
    assert.equal(
      res.status(),
      status,
      method + ' ' + url + ' returned ' + res.status(),
    );
    if (res.ok()) return res.json();
  }
  async function fixture(name, phone) {
    const form = {
      firstName: name,
      lastName: 'Fixture',
      address: '27 Sample Road',
      phone,
      email: name.toLowerCase() + '@example.test',
      jobType: name + ' cleanup',
      jobValue: '180',
    };
    const prior = await write(
      entries,
      { variant: 'customer', form, hedges: {} },
      201,
    );
    await admin.query(
      'UPDATE crm_entries.jobs SET execution=$3 WHERE company_id=$1 AND opportunity_id=$2',
      [
        company,
        prior.id,
        { status: 'completed', endedAt: '2025-06-01T12:00:00Z' },
      ],
    );
    const client = base + '/clients/' + prior.clientId;
    const { preferences } = await get(client);
    await write(client, {
      requestId: randomUUID(),
      revision: 0,
      preferences: { ...preferences, permission: 'granted', smsOptOut: true },
      reason: 'Synthetic call permission',
    });
    const round = base + '/rounds/' + randomUUID();
    await write(round, {
      requestId: randomUUID(),
      name: name + ' review',
      service: form.jobType,
      from: '2025-01-01',
      to: '2025-12-31',
    });
    assert.equal((await get(round)).members.length, 1);
    const opportunity = (variant) =>
      write(
        entries,
        { variant, clientId: prior.clientId, form, hedges: {} },
        201,
      );
    return {
      client,
      opportunity,
      round,
      card: round + '/clients/' + prior.clientId,
      prior,
      form,
    };
  }
  async function open(name) {
    await page.goto(workspace + '/callbacks');
    await button(name + ' review').click();
    await expect(
      page.getByRole('heading', { name: name + ' review' }),
    ).toBeVisible();
  }
  const held = await fixture('Hold', '5145550183');
  const overdue = async () => (await get(dashboard)).retention.due.overdue;
  const before = await overdue();
  await write(held.card, {
    requestId: randomUUID(),
    revision: 0,
    outcome: 'book-later',
    nextOn: '2001-06-01',
    note: 'Promised callback',
    confirmed: false,
    advance: true,
  });
  assert.equal(await overdue(), before + 1);
  await page.setViewportSize({ width: 390, height: 844 });
  await open('Hold');
  const restrictedCard = (await get(held.round)).members[0];
  const preferencesLink = await page
    .getByRole('link', { name: 'Contact preferences', exact: true })
    .getAttribute('href');
  await button('Link opportunity or book').press('Enter');
  await expect(field('Opportunity')).toBeVisible();
  await field('Job value').fill('175');
  await field('Note').fill('Stale conversion');
  await field('Confirm work and outcome').check();

  const preferencesTab = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  try {
    await preferencesTab.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      return route.continue({
        headers: { ...route.request().headers(), ...headers },
      });
    });
    await preferencesTab.goto(origin + '/');
    await preferencesTab
      .getByRole('button', { name: 'Sign in', exact: true })
      .press('Enter');
    await expect(
      preferencesTab.getByRole('link', { name: 'Open workspace' }).first(),
    ).toBeVisible();
    await preferencesTab.goto(new URL(preferencesLink, origin).href);
    await expect(
      preferencesTab.getByRole('heading', { name: 'Hold Fixture' }),
    ).toBeVisible();
    const prefField = (name) =>
      preferencesTab.getByLabel(name, { exact: true });
    const save = preferencesTab.getByRole('button', {
      name: 'Save preferences',
      exact: true,
    });
    const confirm = preferencesTab.getByLabel(/Confirm preference change/);
    const more = preferencesTab.getByText('More contact preferences', {
      exact: true,
    });
    await more.press('Enter');
    await expect(prefField('SMS opt-out')).toBeChecked();
    await prefField('Do not contact').check();
    await prefField('Do not call').check();
    await prefField('Reason for change').fill(
      'Client asked us to stop proactive contact',
    );
    await expect(save).toBeDisabled();
    await confirm.check();
    const preferenceWrite = preferencesTab.waitForResponse(
      (r) => r.url() === held.client && r.request().method() === 'POST',
      { timeout: 5000 },
    );
    await save.click();
    const preferenceReply = await preferenceWrite;
    assert.equal(preferenceReply.status(), 200, await preferenceReply.text());
    await expect(preferencesTab.getByText(/Callbacks on hold/)).toBeVisible();
    await expect(
      preferencesTab.getByRole('button', { name: 'Edit callback' }),
    ).toHaveCount(0);
    await expect(
      preferencesTab.getByRole('button', { name: 'Save reminder' }),
    ).toHaveCount(0);
    assert.equal(await overdue(), before);
    assert.equal((await get(held.client)).preferences.smsOptOut, true);

    const conflict = page.waitForResponse(
      (r) => r.url() === held.card + '/work' && r.request().method() === 'POST',
    );
    await expect(button('Confirm')).toBeEnabled();
    await button('Confirm').press('Enter');
    assert.equal((await conflict).status(), 409);
    await expect(page.getByRole('alert')).toContainText(
      'Refresh before continuing',
    );
    await expect(page.getByRole('alert')).toBeFocused();
    await expect(
      page.getByText('Cards and recorded outcomes', { exact: true }),
    ).toHaveCount(0);
    const refreshed = await get(held.round);
    assert.equal(refreshed.members[0].work, null);
    assert.deepEqual(refreshed.members[0].history, restrictedCard.history);

    await page.route(held.round, (route) => route.fulfill({ status: 503 }), {
      times: 1,
    });
    await button('Refresh').press('Enter');
    await expect(page.getByRole('alert')).toContainText(
      'Callback rounds could not be loaded',
    );
    await expect(page.getByRole('alert')).toBeFocused();
    await expect(
      page.getByText('Cards and recorded outcomes', { exact: true }),
    ).toHaveCount(0);
    await button('Refresh').press('Enter');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: 'Hold review' }),
    ).toBeFocused();
    await page
      .getByText('Cards and recorded outcomes', { exact: true })
      .press('Enter');
    await expect(page.getByText(/Outreach on hold/)).toBeVisible();
    await expect(button('Open or correct')).toHaveCount(0);
    await expect(button('Review matching work')).toHaveCount(0);

    await prefField('Do not contact').uncheck();
    await prefField('Reason for change').fill(
      'Keep only the calling restriction',
    );
    await confirm.check();
    const reinstatementWrite = preferencesTab.waitForResponse(
      (r) => r.url() === held.client && r.request().method() === 'POST',
      { timeout: 5000 },
    );
    await save.click();
    const reinstatementReply = await reinstatementWrite;
    assert.equal(
      reinstatementReply.status(),
      200,
      await reinstatementReply.text(),
    );
    await expect(confirm).not.toBeChecked();
    const { preferences } = await get(held.client);
    assert.equal(preferences.doNotContact, false);
    assert.equal(preferences.callsOnly, true);
    assert.equal(preferences.smsOptOut, true);
    await expect(preferencesTab.getByText(/Callbacks on hold/)).toBeVisible();
    await preferencesTab
      .getByText('Contact preference history', { exact: true })
      .press('Enter');
    await expect(
      preferencesTab.getByText(/Keep only the calling restriction/),
    ).toBeVisible();
    await expect(
      preferencesTab.getByText(/Client asked us to stop proactive contact/),
    ).toBeVisible();
    assert.equal(await overdue(), before);
    console.log(
      'A two-window callback conflict preserved history and kept outreach on hold through refresh and preference correction.',
    );
  } finally {
    await preferencesTab.close();
  }
  const inbound = await held.opportunity('customer');
  assert.equal(inbound.clientId, held.prior.clientId);
  assert.equal((await get(held.round)).members[0].reason, 'restricted');
  await open('Hold');
  await page.getByText('Cards and recorded outcomes', { exact: true }).click();
  await expect(page.getByText(/Outreach on hold/)).toBeVisible();
  await expect(button('Review matching work')).toHaveCount(0);

  const shared = await fixture('Sharedline', '5145550185');
  await write(shared.card, {
    requestId: randomUUID(),
    revision: 0,
    outcome: 'book-later',
    nextOn: '2001-06-01',
    note: 'Before shared number',
    confirmed: false,
    advance: true,
  });
  assert.equal(await overdue(), before + 1);
  await write(
    entries,
    {
      variant: 'warm-lead',
      form: {
        ...shared.form,
        firstName: 'Neighbor',
        phone: '15145550185',
        email: 'neighbor-review@example.test',
      },
      hedges: {},
    },
    201,
  );
  assert.equal(await overdue(), before);
  assert.equal((await get(shared.client)).phoneReview, true);
  assert.equal((await get(shared.round)).members[0].reason, 'review');
  await page.goto(workspace + '/retention/' + shared.prior.clientId);
  await expect(page.getByText(/missing or shared phone number/)).toBeVisible();
  await expect(button('Edit callback')).toHaveCount(0);
  const mixed = await fixture('Matching', '5145550184');
  const quote = await mixed.opportunity('warm-lead');
  const booked = await mixed.opportunity('customer');
  const calendar = entries + '/' + booked.id + '/calendar';
  const slot = (hour) => ({
    start: '2090-06-10T' + hour + ':00:00.000Z',
    end: '2090-06-10T' + (hour + 1) + ':00:00.000Z',
  });
  await write(calendar, { ...slot(12), expectedRevision: '0' }, 200, 'PUT');
  async function review() {
    await page
      .getByText('Cards and recorded outcomes', { exact: true })
      .click();
    await button('Review matching work').click();
    await expect(field('Opportunity')).toHaveValue('');
  }
  await open('Matching');
  await expect(page.getByText(/Existing work needs review/)).toBeVisible();
  await review();
  await expect(
    page.getByRole('heading', { name: 'Matching Fixture' }),
  ).toBeFocused();
  await field('Opportunity').selectOption(quote.id);
  await field('Book now').check();
  await field('Confirm work and outcome').check();
  await field('Opportunity').selectOption(booked.id);
  await expect(field('Book now')).toHaveCount(0);
  await expect(field('Start')).toHaveCount(0);
  await expect(field('Confirm work and outcome')).not.toBeChecked();
  await expect(page.getByText(/Link this booking/)).toBeVisible();
  await button('Cancel').click();
  await expect(button('Save outcome')).toHaveCount(0);
  assert.equal((await get(mixed.round)).members[0].work, null);
  await button('Review matching work').click();
  const linkBooking = async () => {
    await field('Opportunity').selectOption(booked.id);
    await field('Note').fill('Inbound booking confirmed');
    await field('Confirm work and outcome').check();
    await button('Confirm').click();
  };
  await expect(field('Opportunity')).toHaveValue('');
  await write(
    calendar,
    { ...slot(15), expectedRevision: (await get(calendar)).revision },
    200,
    'PATCH',
  );
  await linkBooking();
  await expect(page.getByRole('alert')).toContainText(
    'Refresh before continuing',
  );
  assert.equal((await get(mixed.round)).members[0].work, null);
  await expect(page.getByRole('alert')).toBeFocused();
  await button('Refresh').click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await review();
  await linkBooking();
  await expect(
    page.getByText('No eligible unhandled cards remain.'),
  ).toBeVisible();
  const member = (await get(mixed.round)).members[0];
  assert.equal(member.work.opportunityId, booked.id);
  assert.equal(member.work.state, 'booked');
  assert.equal(
    (
      await admin.query(
        'SELECT 1 FROM crm_entries.opportunities WHERE company_id=$1 AND client_id=$2',
        [company, booked.clientId],
      )
    ).rowCount,
    3,
  );
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await page.setViewportSize({ width: 1280, height: 800 });
}
module.exports = { verifyCallbackHandoff };

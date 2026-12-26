const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { expect } = require('@playwright/test');

async function verifyCallbackHandoff({ page, origin, scope, headers, admin }) {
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
  await expect(button('Link opportunity or book')).toBeVisible();
  await page
    .getByRole('link', { name: 'Contact preferences', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Hold Fixture' }),
  ).toBeVisible();
  await field('Do not contact').check();
  await field('Reason for change').fill('Client declined calls');
  await page.getByLabel(/Confirm preference change/).check();
  await button('Save preferences').click();
  await expect(page.getByText(/Callbacks on hold/)).toBeVisible();
  await expect(button('Edit callback')).toHaveCount(0);
  await expect(button('Save reminder')).toHaveCount(0);
  assert.equal(await overdue(), before);
  assert.equal((await get(held.client)).preferences.smsOptOut, true);
  await write(
    held.card + '/work',
    {
      requestId: randomUUID(),
      revision: 1,
      service: held.form.jobType,
      opportunityId: null,
      jobValue: '175',
      booking: null,
      note: 'Stale conversion',
      confirmed: true,
    },
    409,
  );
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
  await button('Review matching work').click();
  await expect(field('Opportunity')).toHaveValue('');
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

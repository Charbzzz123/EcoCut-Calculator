const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

async function verifyHubAccess({
  browser,
  origin,
  admin,
  ownerId,
  ownerToken,
  applicantToken,
  companyId,
  otherCompanyId,
  client,
}) {
  const companyName = 'Other test company';
  const subject = 'qa-access-applicant';
  const workspace = origin + '/hub/workspace/' + companyId + '/clients';
  const clientApi = '/api/clients/postgres/companies/' + companyId;
  const errors = [];
  const sessions = [];
  const button = (page, name) =>
    page.getByRole('button', { name, exact: true });
  const company = (page) =>
    page
      .getByRole('article')
      .filter({
        has: page.getByRole('heading', { name: companyName, exact: true }),
      });
  const alert = (page) =>
    page
      .getByRole('alert')
      .filter({ hasText: 'You do not have access to this workspace.' });
  const pending = (page) =>
    company(page)
      .getByRole('status')
      .filter({ hasText: 'Access request pending' });
  const open = (page) =>
    company(page).getByRole('link', { name: 'Open workspace', exact: true });

  async function signIn(account, token, width) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    sessions.push(page);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(
      (name) => sessionStorage.setItem('hub-fixture-account', name),
      account,
    );
    await page.route('**/*', (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      return route.continue({
        headers: { ...req.headers(), authorization: 'Bearer ' + token },
      });
    });
    await page.goto(origin + '/hub');
    await button(page, 'Sign in').press('Enter');
    await expect(company(page)).toBeVisible();
    return page;
  }

  async function accessibleWidth(page, width) {
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
  }

  async function confirmed(manager, action, title, label, cancel = false) {
    const row = manager.locator('.item').filter({ hasText: subject });
    await button(row, action).press('Enter');
    const dialog = manager.getByRole('dialog', { name: title });
    await expect(dialog).toContainText(subject);
    await expect(dialog).toContainText(companyName);
    if (cancel) await button(dialog, 'Cancel').press('Enter');
    else await button(dialog, label).press('Enter');
    await expect(dialog).toHaveCount(0);
  }

  async function checkScoped(page, path, token, status) {
    const response = await page.request.get(origin + path, {
      headers: { authorization: 'Bearer ' + token },
    });
    assert.equal(response.status(), status, path);
  }

  const provisioned = await admin.query(
    'INSERT INTO crm_access.access_managers(user_id) VALUES($1) ON CONFLICT (user_id) DO NOTHING',
    [ownerId],
  );
  try {
    const applicant = await signIn('applicant', applicantToken, 320);
    const second = await signIn('applicant', applicantToken, 390);
    const manager = await signIn('manager', ownerToken, 1440);
    await expect(
      applicant.getByRole('heading', { name: 'Manage access' }),
    ).toHaveCount(0);
    await applicant.goto(workspace);
    await expect(alert(applicant)).toBeVisible();
    await expect(
      applicant.getByRole('link', { name: 'Company hub' }),
    ).toBeVisible();
    await checkScoped(applicant, clientApi, applicantToken, 403);
    await applicant.getByRole('link', { name: 'Company hub' }).press('Enter');

    await button(company(applicant), 'Request access').press('Enter');
    await expect(pending(applicant)).toBeVisible();
    // The second tab still displays the old picker, so both requests reach the real API.
    await button(company(second), 'Request access').press('Enter');
    await expect(pending(second)).toBeVisible();
    await expect(open(applicant)).toHaveCount(0);
    await checkScoped(applicant, clientApi, applicantToken, 403);
    await button(manager, 'Refresh access').press('Enter');
    await expect(
      manager.locator('.item').filter({ hasText: subject }),
    ).toHaveCount(1);
    await manager.setViewportSize({ width: 320, height: 844 });
    await accessibleWidth(manager, 320);
    await confirmed(manager, 'Deny', 'Deny access request?', 'Deny request');
    await manager.setViewportSize({ width: 1440, height: 844 });
    await expect(manager.getByText('No pending requests.')).toBeVisible();
    await button(applicant, 'Refresh access').press('Enter');
    await expect(pending(applicant)).toHaveCount(0);
    await expect(open(applicant)).toHaveCount(0);
    await checkScoped(applicant, clientApi, applicantToken, 403);

    await button(company(applicant), 'Request access').press('Enter');
    await expect(pending(applicant)).toBeVisible();
    await button(manager, 'Refresh access').press('Enter');
    await confirmed(manager, 'Approve', 'Grant owner access?', 'Grant access');
    await expect(
      button(manager.locator('.item').filter({ hasText: subject }), 'Revoke'),
    ).toBeVisible();
    await button(applicant, 'Refresh access').press('Enter');
    await open(applicant).press('Enter');
    await expect(applicant).toHaveURL(workspace);
    await applicant
      .getByRole('textbox', { name: 'Search clients' })
      .fill(client);
    await button(applicant, 'Apply filters').press('Enter');
    const record = applicant.getByRole('listitem').filter({ hasText: client });
    await expect(record).toBeVisible();
    await accessibleWidth(applicant, 320);
    const bookmark = applicant.url();
    await checkScoped(
      applicant,
      '/api/clients/postgres/companies/' + otherCompanyId,
      applicantToken,
      403,
    );

    await confirmed(
      manager,
      'Revoke',
      'Revoke membership?',
      'Revoke access',
      true,
    );
    await checkScoped(applicant, clientApi, applicantToken, 200);
    await confirmed(manager, 'Revoke', 'Revoke membership?', 'Revoke access');
    await expect(
      manager.locator('.item').filter({ hasText: subject }),
    ).toHaveCount(0);
    // An open workspace must recheck access as soon as the user requests more data.
    const denied = applicant.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.startsWith(clientApi + '/') &&
        response.status() === 403,
    );
    await button(record, 'View history').press('Enter');
    await denied;
    await expect(alert(applicant)).toBeVisible();
    await expect(applicant.getByText(client)).toHaveCount(0);
    await expect(
      applicant.getByRole('navigation', { name: 'Workspace sections' }),
    ).toHaveCount(0);
    await applicant.goto(bookmark);
    await expect(alert(applicant)).toBeVisible();
    await expect(applicant.getByText(client)).toHaveCount(0);
    await checkScoped(applicant, clientApi, applicantToken, 403);
    await checkScoped(manager, clientApi, ownerToken, 200);

    const decisions = await admin.query(
      `SELECT a.action, a.actor_id, a.target_id, a.company_id
         FROM crm_access.access_audit a
         JOIN crm_access.identities i ON i.user_id=a.target_id
         WHERE i.subject=$1 ORDER BY a.recorded_at`,
      [subject],
    );
    assert.deepEqual(
      decisions.rows.map(({ action }) => action),
      ['requested', 'denied', 'requested', 'approved', 'revoked'],
    );
    for (const row of decisions.rows) {
      assert.equal(row.company_id, companyId);
      assert.equal(
        row.actor_id,
        row.action === 'requested' ? row.target_id : ownerId,
      );
    }
    assert.deepEqual(errors, []);
  } finally {
    await Promise.all(sessions.map((page) => page.close()));
    if (provisioned.rowCount)
      await admin.query(
        'DELETE FROM crm_access.access_managers WHERE user_id=$1',
        [ownerId],
      );
  }
}

module.exports = { verifyHubAccess };

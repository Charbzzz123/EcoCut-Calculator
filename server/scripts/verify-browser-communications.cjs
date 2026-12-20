const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');

const {
  withOwnerCompanyTransaction,
} = require('../src/postgres/company-transaction.ts');

async function verifyBrowserCommunications(
  page,
  { admin, ownerId, scope, pool },
) {
  const checkpoints = () =>
    withOwnerCompanyTransaction(
      pool,
      scope,
      'read',
      async (db) =>
        (
          await db.query(`SELECT company_id, kind, legacy_key, payload->>'cursor_value' AS position
      FROM crm_communications.records
      WHERE kind IN ('cursor','webhook_event')
      ORDER BY kind,legacy_key`)
        ).rows,
    );
  const before = await checkpoints();
  assert.deepEqual(before, [
    {
      company_id: scope.companyId,
      kind: 'cursor',
      legacy_key: 'messages',
      position: 'cursor-position',
    },
    {
      company_id: scope.companyId,
      kind: 'webhook_event',
      legacy_key: 'event-one',
      position: null,
    },
  ]);
  const company = scope.companyId;
  const writes = [];
  page.on('request', (r) => {
    if (!['GET', 'HEAD'].includes(r.method()))
      writes.push(new URL(r.url()).pathname);
  });
  const visit = (path) => page.goto(new URL(path, page.url()).href);
  await visit('/communications/chats/postgres/' + company);
  await page.getByRole('button', { name: /Synthetic Contact/ }).click();
  const thread = page.getByRole('region', { name: 'Selected conversation' });
  await expect(thread).toContainText('Synthetic chat');
  await expect(thread).toContainText('Chats are read-only');
  await expect(
    thread.getByRole('region', { name: 'Linked client context' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /Sync Quo chats|Send message/ }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(thread).toContainText('Synthetic chat');

  const membership = [company, ownerId];
  const revoked = await admin.query(
    'UPDATE crm_access.memberships SET revoked_at=now() WHERE company_id=$1 AND user_id=$2 AND revoked_at IS NULL',
    membership,
  );
  assert.equal(revoked.rowCount, 1);
  try {
    await visit('/communications/broadcast/postgres/' + company + '/held');
    await expect(page.getByRole('alert')).toContainText(
      'active owner membership',
    );
    await expect(page.getByRole('listitem')).toHaveCount(0);
  } finally {
    await admin.query(
      'UPDATE crm_access.memberships SET revoked_at=NULL WHERE company_id=$1 AND user_id=$2',
      membership,
    );
  }
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(
    page.getByRole('list', { name: 'Campaign IDs' }).getByRole('listitem'),
  ).toHaveText(['campaign']);
  assert.deepEqual(writes, []);
  assert.deepEqual(await checkpoints(), before);
}
module.exports = { verifyBrowserCommunications };

const assert = require('node:assert/strict');
const { Pool } = require('pg');
const {
  withOwnerCompanyTransaction,
} = require('../src/postgres/company-transaction.ts');
const {
  withSyntheticPostgresRestore,
} = require('./synthetic-postgres-restore.cjs');

const tables = [
  'crm_entries.clients',
  'crm_entries.opportunities',
  'crm_entries.jobs',
  'crm_entries.retention_events',
  'crm_crew.roster',
  'crm_crew.assignments',
  'crm_crew.history',
  'crm_crew.hours',
  'crm_finance.contracts',
  'crm_finance.changes',
  'crm_finance.cash_ledger',
  'crm_finance.bills',
  'crm_inventory.categories',
  'crm_inventory.items',
  'crm_inventory.stock_movements',
  'crm_communications.held_dispatches',
];

async function snapshot(pool, scope, otherId) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) => {
    const snapshot = {};
    for (const table of tables) {
      // Ask for both companies. Company isolation must filter the other tenant here.
      // The runtime can see held campaign IDs only, as in the held history UI.
      const projection =
        table === 'crm_communications.held_dispatches'
          ? 'company_id, campaign_id'
          : '*';
      const result = await client.query(
        `SELECT company_id, to_jsonb(record) AS data
         FROM (SELECT ${projection} FROM ${table} WHERE company_id IN ($1, $2)) AS record
         ORDER BY to_jsonb(record)::text COLLATE "C"`,
        [scope.companyId, otherId],
      );
      assert.ok(
        result.rows.every((r) => r.company_id === scope.companyId),
        table,
      );
      snapshot[table] = result.rows;
    }
    return snapshot;
  });
}

async function verifyOperatingDayRestore({
  control,
  source,
  bin,
  pool,
  scope,
  otherScope,
  runtimeUrl,
}) {
  const scopes = [
    [scope, otherScope.companyId],
    [otherScope, scope.companyId],
  ];
  const before = [];
  for (const [active, otherId] of scopes)
    before.push(await snapshot(pool, active, otherId));
  for (const table of tables)
    assert.ok(before[0][table].length, 'Empty primary fixture for ' + table);
  assert.ok(
    before[1]['crm_inventory.categories'].length,
    'Empty second company fixture',
  );

  await withSyntheticPostgresRestore(control, source, bin, async (restored) => {
    const url = new URL(runtimeUrl);
    url.pathname = restored.pathname;
    const fresh = new Pool({ connectionString: url.href, max: 1 });
    try {
      for (const [index, [active, otherId]] of scopes.entries()) {
        const after = await snapshot(fresh, active, otherId);
        for (const table of tables)
          assert.deepEqual(after[table], before[index][table], table);
      }
      console.log(
        'Restored the browser operating day for both companies across %d tables.',
        tables.length,
      );
    } finally {
      await fresh.end();
    }
  });
}

module.exports = { verifyOperatingDayRestore };

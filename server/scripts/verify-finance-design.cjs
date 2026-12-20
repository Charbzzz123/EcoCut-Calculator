// Design-only probe for the disposable storage rehearsal. No application routes use it.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { Client, Pool } = require('pg');
const {
  withOwnerCompanyTransaction,
} = require('../src/postgres/company-transaction.ts');
const {
  withSyntheticPostgresRestore,
} = require('./synthetic-postgres-restore.cjs');

async function verifyFinanceDesign({
  admin,
  pool,
  scope,
  otherCompanyId,
  control,
  source,
  runtimeUrl,
  restoreBin,
}) {
  await admin.query(
    readFileSync(
      join(__dirname, '..', 'postgres', 'tests', 'finance-design-probe.sql'),
      'utf8',
    ),
  );
  await admin.query(
    "INSERT INTO finance_design_probe.accounts VALUES ($1,'other','bank','2026-01-01',500)",
    [otherCompanyId],
  );
  const write = (fn) => withOwnerCompanyTransaction(pool, scope, 'write', fn);
  const read = (p) =>
    withOwnerCompanyTransaction(
      p,
      scope,
      'read',
      async (client) =>
        (
          await client.query(
            'SELECT id,opening_cents::text FROM finance_design_probe.accounts ORDER BY id',
          )
        ).rows,
    );
  await write(async (client) => {
    await client.query(
      "INSERT INTO finance_design_probe.accounts VALUES ($1,'cash','cash','2026-01-01',15000),($1,'bank','bank','2026-01-01',200000)",
      [scope.companyId],
    );
    await client.query(
      "INSERT INTO finance_design_probe.transfers VALUES ($1,'deposit','cash','bank',10000,'2026-01-02')",
      [scope.companyId],
    );
    await client.query(
      "INSERT INTO finance_design_probe.bills VALUES ($1,'bill-1','supplier-a','INV-123'),($1,'bill-2','supplier-b','INV-123')",
      [scope.companyId],
    );
    await client.query(
      "INSERT INTO finance_design_probe.categories VALUES ($1,'mowers','Mowers')",
      [scope.companyId],
    );
    await client.query(
      "INSERT INTO finance_design_probe.assets VALUES ($1,'mower-1','mowers')",
      [scope.companyId],
    );
  });
  await assert.rejects(
    write((c) =>
      c.query(
        "INSERT INTO finance_design_probe.bills VALUES ($1,'duplicate','supplier-a',' inv-123 ')",
        [scope.companyId],
      ),
    ),
    { code: '23505' },
  );
  await assert.rejects(
    write((c) =>
      c.query(
        "INSERT INTO finance_design_probe.accounts VALUES ($1,'forbidden','cash','2026-01-01',0)",
        [otherCompanyId],
      ),
    ),
    { code: '42501' },
  );
  await assert.rejects(
    write((c) =>
      c.query(
        "INSERT INTO finance_design_probe.transfers VALUES ($1,'bad','cash','other',100,'2026-01-02')",
        [scope.companyId],
      ),
    ),
    { code: '23503' },
  );
  await assert.rejects(
    write((c) =>
      c.query(
        "INSERT INTO finance_design_probe.transfers VALUES ($1,'same','cash','cash',100,'2026-01-02')",
        [scope.companyId],
      ),
    ),
    { code: '23514' },
  );
  const totals = await withOwnerCompanyTransaction(
    pool,
    scope,
    'read',
    async (c) =>
      (
        await c.query(`SELECT a.id, (a.opening_cents + coalesce(sum(
      CASE WHEN t.from_account=a.id THEN -t.cents WHEN t.to_account=a.id THEN t.cents ELSE 0 END
    ),0))::text AS balance FROM finance_design_probe.accounts a
    LEFT JOIN finance_design_probe.transfers t ON t.company_id=a.company_id
    GROUP BY a.company_id,a.id,a.opening_cents ORDER BY a.id`)
      ).rows,
  );
  assert.deepEqual(totals, [
    { id: 'bank', balance: '210000' },
    { id: 'cash', balance: '5000' },
  ]);
  const before = await read(pool);
  assert.equal(before.length, 2);
  assert.equal(
    (await pool.query('SELECT * FROM finance_design_probe.accounts')).rowCount,
    0,
  );
  if (restoreBin) {
    await withSyntheticPostgresRestore(
      control,
      source,
      restoreBin,
      async (restored) => {
        const url = new URL(runtimeUrl);
        url.pathname = restored.pathname;
        const restoredPool = new Pool({ connectionString: url.href, max: 1 });
        try {
          assert.deepEqual(await read(restoredPool), before);
          const rows = await withOwnerCompanyTransaction(
            restoredPool,
            scope,
            'read',
            async (c) =>
              (
                await c.query(
                  'SELECT id,cents::text FROM finance_design_probe.transfers ORDER BY id',
                )
              ).rows,
          );
          assert.deepEqual(rows, [{ id: 'deposit', cents: '10000' }]);
          assert.equal(
            (
              await restoredPool.query(
                'SELECT * FROM finance_design_probe.accounts',
              )
            ).rowCount,
            0,
          );
        } finally {
          await restoredPool.end();
        }
      },
    );
  }
}
module.exports = { verifyFinanceDesign };

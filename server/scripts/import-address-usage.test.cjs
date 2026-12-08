const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const {
  appendFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve, dirname } = require('node:path');
const { test } = require('node:test');
const Database = require('better-sqlite3');
const { Client } = require('pg');
const { createBackup } = require('./sqlite-archive.cjs');
const {
  importAddressUsage,
  readAddressSnapshot,
} = require('./import-address-usage.cjs');

const updatedAt = '2026-12-07T12:00:00.000Z';
const cut = {
  companyId: '00000000-0000-4000-8000-000000000001',
  accountKey: 'cut-test',
  sourceId: 'cut-source',
};
const air = {
  companyId: '00000000-0000-4000-8000-000000000002',
  accountKey: 'air-test',
  sourceId: 'air-source',
};
const ownerId = '00000000-0000-4000-8000-000000000011';

async function fixture(t, rows, version = 1) {
  const directory = mkdtempSync(join(tmpdir(), 'ecogrand-import-test-'));
  t.after(() => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    rmSync(directory, { recursive: true, force: true });
  });
  const originals = join(directory, 'originals');
  mkdirSync(originals);
  const sourcePaths = [
    'entries',
    'employees',
    'communications',
    'address-usage',
  ].map((name) => {
    const file = name + '.db';
    const path = join(originals, file);
    const db = new Database(path);
    try {
      if (name === 'address-usage') {
        db.exec(`
          CREATE TABLE ecocut_schema_migrations (namespace text, version integer);
          CREATE TABLE address_usage (month_key text, metric text, count integer, updated_at text);
        `);
        db.prepare('INSERT INTO ecocut_schema_migrations VALUES (?, ?)').run(
          name,
          version,
        );
        const insert = db.prepare(
          'INSERT INTO address_usage VALUES (?, ?, ?, ?)',
        );
        for (const row of rows) insert.run(...row);
      }
    } finally {
      db.close();
    }
    return { name, file, path };
  });
  return createBackup({
    destinationRoot: join(directory, 'backups'),
    sourcePaths,
  });
}

test('preflight command preserves source rows without a database and rejects backup tampering', async (t) => {
  const snapshotPath = await fixture(t, [
    ['2026-12', 'autocomplete_requests', 500, updatedAt],
  ]);
  assert.deepEqual(readAddressSnapshot(snapshotPath).rows, [
    {
      month_key: '2026-12',
      metric: 'autocomplete_requests',
      count: 500,
      updated_at: updatedAt,
    },
  ]);
  const output = execFileSync(
    process.execPath,
    [
      join(__dirname, 'import-address-usage.cjs'),
      '--backup',
      snapshotPath,
      '--company',
      cut.companyId,
      '--account',
      cut.accountKey,
      '--source',
      cut.sourceId,
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, ECOGRAND_ADDRESS_IMPORT_DATABASE_URL: '' },
    },
  );
  assert.deepEqual(JSON.parse(output), { status: 'preflight', rows: 1 });
  appendFileSync(join(snapshotPath, 'entries.db'), 'changed');
  assert.throws(
    () => readAddressSnapshot(snapshotPath),
    /verify the SQLite backup/,
  );
});

test('preflight rejects unverified WAL contents', async (t) => {
  const snapshotPath = await fixture(t, []);
  appendFileSync(join(snapshotPath, 'address-usage.db-wal'), 'changed');
  assert.throws(
    () => readAddressSnapshot(snapshotPath),
    /verify the SQLite backup/,
  );
});

test('preflight rejects unsupported schemas, invalid rows and duplicate counters', async (t) => {
  const fixtures = [
    { schema: 2, rows: [], error: /schema version/ },
    {
      rows: [['2026-13', 'autocomplete_requests', 3, updatedAt]],
      error: /unsupported counter/,
    },
    {
      rows: [['2026-12', 'unknown_metric', 3, updatedAt]],
      error: /unsupported counter/,
    },
    {
      rows: [['2026-12', 'autocomplete_requests', -1, updatedAt]],
      error: /unsupported counter/,
    },
    {
      rows: [['2026-12', 'autocomplete_requests', 1, 'invalid']],
      error: /unsupported counter/,
    },
    {
      rows: Array.from({ length: 2 }, () => [
        '2026-12',
        'autocomplete_requests',
        1,
        updatedAt,
      ]),
      error: /unsupported counter/,
    },
  ];
  for (const { schema, rows, error } of fixtures) {
    const path = await fixture(t, rows, schema);
    assert.throws(() => readAddressSnapshot(path), error);
  }
});

const testDatabaseUrl = process.env.ECOGRAND_PG_DISPOSABLE_TEST_URL;

test(
  'PostgreSQL imports once, rejects drift and rolls back failed batches',
  { skip: !testDatabaseUrl },
  async (t) => {
    const dbUrl = new URL(testDatabaseUrl);
    assert.match(dbUrl.pathname, /^\/ecogrand_test_[a-z0-9_]+$/);
    const admin = new Client({ connectionString: testDatabaseUrl });
    await admin.connect();
    t.after(() => admin.end());
    for (const name of [
      '001_company_access.sql',
      '002_address_usage.sql',
      '006_address_reservations.sql',
    ]) {
      await admin.query(
        readFileSync(
          join(__dirname, '..', 'postgres', 'migrations', name),
          'utf8',
        ),
      );
    }
    await admin.query('SET ROLE ecogrand_access_admin');
    for (const [mapping, slug] of [
      [cut, 'ecocut'],
      [air, 'ecoair'],
    ]) {
      await admin.query(
        'INSERT INTO crm_access.companies (id, slug, name) VALUES ($1, $2, $2)',
        [mapping.companyId, slug],
      );
      await admin.query(
        "INSERT INTO crm_usage.address_accounts (company_id, provider, account_key, legacy_source_id) VALUES ($1, 'google', $2, $3)",
        [mapping.companyId, mapping.accountKey, mapping.sourceId],
      );
    }
    await admin.query('INSERT INTO crm_access.users (id) VALUES ($1)', [
      ownerId,
    ]);
    await admin.query(
      "INSERT INTO crm_access.identities (issuer, subject, user_id) VALUES ('https://test.example', 'owner', $1)",
      [ownerId],
    );
    await admin.query(
      "INSERT INTO crm_access.identities (issuer, subject, user_id) VALUES ('urn:ecogrand:synthetic', 'address-usage', $1)",
      [ownerId],
    );
    await admin.query(
      "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'owner')",
      [cut.companyId, ownerId],
    );
    await admin.query('RESET ROLE');
    const createLogin = async (role) => {
      const name = 'fixture_' + randomBytes(6).toString('hex');
      const password = randomBytes(24).toString('hex');
      await admin.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`);
      await admin.query(`GRANT ${role} TO ${name}`);
      const url = new URL(testDatabaseUrl);
      url.username = name;
      url.password = password;
      const client = new Client({ connectionString: url.toString() });
      await client.connect();
      t.after(() => client.end());
      return { client, url };
    };
    const { client: importLogin } = await createLogin('ecogrand_usage_import');
    const { client: secondImportLogin } = await createLogin(
      'ecogrand_usage_import',
    );
    const { client: appLogin, url: runtimeUrl } =
      await createLogin('ecogrand_runtime');
    const cutSnapshot = readAddressSnapshot(
      await fixture(t, [['2026-12', 'autocomplete_requests', 400, updatedAt]]),
    );
    const airSnapshot = readAddressSnapshot(
      await fixture(t, [['2026-12', 'autocomplete_requests', 90, updatedAt]]),
    );

    await assert.rejects(
      importAddressUsage(admin, cut, cutSnapshot),
      /restricted import login/,
    );
    await assert.rejects(
      importAddressUsage(
        importLogin,
        { ...cut, companyId: air.companyId },
        cutSnapshot,
      ),
      /No approved/,
    );
    const attempts = await Promise.all([
      importAddressUsage(importLogin, cut, cutSnapshot),
      importAddressUsage(secondImportLogin, cut, cutSnapshot),
    ]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [
      'imported',
      'unchanged',
    ]);
    await assert.rejects(
      importAddressUsage(importLogin, cut, airSnapshot),
      /Snapshot or imported counters changed/,
    );

    // Fail after inserting the counters to prove that the ledger and counters commit together.
    await admin.query(`
    CREATE FUNCTION public.fixture_reject_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'fixture failure'; END;
    $$;
    CREATE TRIGGER fixture_reject_ledger BEFORE INSERT ON crm_usage.address_imports
      FOR EACH ROW EXECUTE FUNCTION public.fixture_reject_ledger();
  `);
    await assert.rejects(
      importAddressUsage(importLogin, air, airSnapshot),
      /fixture failure/,
    );
    assert.equal(
      (
        await admin.query(
          'SELECT FROM crm_usage.address_monthly WHERE company_id = $1',
          [air.companyId],
        )
      ).rowCount,
      0,
    );
    await admin.query(
      'DROP TRIGGER fixture_reject_ledger ON crm_usage.address_imports',
    );
    assert.equal(
      (await importAddressUsage(importLogin, air, airSnapshot)).status,
      'imported',
    );

    await appLogin.query('BEGIN');
    await appLogin.query(
      `SELECT set_config('crm.identity_issuer','https://test.example',true),
    set_config('crm.identity_subject','owner',true), set_config('crm.company_id',$1,true)`,
      [cut.companyId],
    );
    assert.deepEqual(
      (await appLogin.query('SELECT count::int FROM crm_usage.address_monthly'))
        .rows,
      [{ count: 400 }],
    );
    await appLogin.query("SELECT set_config('crm.company_id',$1,true)", [
      air.companyId,
    ]);
    assert.equal(
      (await appLogin.query('SELECT FROM crm_usage.address_monthly')).rowCount,
      0,
    );
    await appLogin.query('COMMIT');
    assert.equal(
      (await appLogin.query('SELECT FROM crm_usage.address_monthly')).rowCount,
      0,
    );
    await assert.rejects(
      appLogin.query('SELECT * FROM crm_usage.address_imports'),
      { code: '42501' },
    );

    await t.test(
      'two application instances share the same quota',
      async (t) => {
        require('reflect-metadata');
        require('ts-node').register({
          project: join(__dirname, '..', 'tsconfig.json'),
          transpileOnly: true,
        });
        const { Test } = require('@nestjs/testing');
        const {
          AddressesModule,
        } = require('../src/addresses/addresses.module.ts');
        const {
          AddressesService,
        } = require('../src/addresses/addresses.service.ts');
        const {
          AddressesUsageRepository,
        } = require('../src/addresses/addresses.repository.ts');
        const env = {
          NODE_ENV: 'test',
          ADDRESS_PROVIDER: 'google',
          GOOGLE_MAPS_API_KEY: 'test-key',
          ADDRESS_DETAILS_CAP_MONTHLY: '4',
          ECOGRAND_SYNTHETIC_ADDRESS_DATABASE_URL: runtimeUrl.href,
          ECOGRAND_SYNTHETIC_ADDRESS_COMPANY_ID: cut.companyId,
          ECOGRAND_SYNTHETIC_ADDRESS_ACCOUNT_KEY: cut.accountKey,
        };
        for (const [name, value] of Object.entries(env)) {
          const previous = process.env[name];
          process.env[name] = value;
          t.after(() => {
            if (previous === undefined) delete process.env[name];
            else process.env[name] = previous;
          });
        }
        async function startModule() {
          const module = await Test.createTestingModule({
            imports: [AddressesModule],
          }).compile();
          t.after(() => module.close());
          return module;
        }
        const first = await startModule();
        const second = await startModule();
        const provider = t.mock.method(global, 'fetch', async () =>
          Response.json({
            id: 'synthetic',
            formattedAddress: '1 Example Street',
          }),
        );
        const services = [
          first.get(AddressesService),
          second.get(AddressesService),
        ];
        const results = await Promise.all(
          Array.from({ length: 12 }, (_, index) =>
            services[index % 2].validate({ suggestionId: 'synthetic' }),
          ),
        );
        assert.equal(
          results.filter(({ status }) => status === 'quota_reached').length,
          8,
        );
        assert.equal(provider.mock.callCount(), 4);
        assert.equal(
          (await services[1].getUsage()).counts.placeDetailsRequests,
          4,
        );
        const store = first.get(AddressesUsageRepository);
        assert.equal(
          await store.tryReserveRequest(
            '2026-12',
            'autocomplete_requests',
            401,
          ),
          true,
        );
        assert.equal(
          await store.tryReserveRequest(
            '2026-12',
            'autocomplete_requests',
            401,
          ),
          false,
        );
        assert.equal(
          (await store.getMonthlyCounts('2026-12')).autocomplete_requests,
          401,
        );
        process.env.ECOGRAND_SYNTHETIC_ADDRESS_COMPANY_ID = air.companyId;
        process.env.ECOGRAND_SYNTHETIC_ADDRESS_ACCOUNT_KEY = air.accountKey;
        const unauthorized = await startModule();
        await assert.rejects(
          unauthorized
            .get(AddressesService)
            .validate({ suggestionId: 'synthetic' }),
          /Address usage account unavailable/,
        );
        assert.equal(provider.mock.callCount(), 4);
      },
    );

    await admin.query(
      'UPDATE crm_usage.address_monthly SET count = count + 1 WHERE company_id = $1',
      [cut.companyId],
    );
    await assert.rejects(
      importAddressUsage(importLogin, cut, cutSnapshot),
      /Snapshot or imported counters changed/,
    );
  },
);

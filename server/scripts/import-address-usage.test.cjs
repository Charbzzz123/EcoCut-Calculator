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
      '032_shared_address_quotas.sql',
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

        await t.test(
          'shared cap counts both companies without exposing their usage',
          async () => {
            await admin.query('SET ROLE ecogrand_access_admin');
            await admin.query(
              "INSERT INTO crm_access.memberships (company_id, user_id, role) VALUES ($1, $2, 'owner')",
              [air.companyId, ownerId],
            );
            await admin.query(
              "INSERT INTO crm_usage.address_quota_groups VALUES ('shared-test', 493, 7)",
            );
            await admin.query(
              "UPDATE crm_usage.address_accounts SET quota_group_key = 'shared-test' WHERE company_id = ANY($1::uuid[])",
              [[cut.companyId, air.companyId]],
            );
            await admin.query('RESET ROLE');

            process.env.ADDRESS_DETAILS_CAP_MONTHLY = '100';
            const airModule = await startModule();
            const airService = airModule.get(AddressesService);
            const airStore = airModule.get(AddressesUsageRepository);
            const results = await Promise.all(
              Array.from({ length: 12 }, (_, index) =>
                [services[0], airService][index % 2].validate({
                  suggestionId: 'synthetic',
                }),
              ),
            );
            assert.equal(
              results.filter(({ status }) => status === 'quota_reached').length,
              9,
            );
            assert.equal(provider.mock.callCount(), 7);
            const cutUsage = await services[0].getUsage();
            const airUsage = await airService.getUsage();
            assert.equal(
              cutUsage.counts.placeDetailsRequests +
                airUsage.counts.placeDetailsRequests,
              7,
            );
            assert.ok(cutUsage.counts.placeDetailsRequests >= 4);
            assert.ok(airUsage.counts.placeDetailsRequests <= 3);

            // 401 EcoCut attempts and 90 EcoAir attempts already used the shared limit.
            const counters = [store, airStore];
            const importedMonth = '2026-12';
            assert.equal(
              await store.tryReserveRequest(
                importedMonth,
                'autocomplete_requests',
                401,
              ),
              false,
            );
            const attempts = await Promise.all(
              Array.from({ length: 12 }, (_, index) =>
                counters[index % 2].tryReserveRequest(
                  importedMonth,
                  'autocomplete_requests',
                  1000,
                ),
              ),
            );
            assert.equal(attempts.filter(Boolean).length, 2);
            const cutCount = (await store.getMonthlyCounts(importedMonth))
              .autocomplete_requests;
            const airCount = (await airStore.getMonthlyCounts(importedMonth))
              .autocomplete_requests;
            assert.ok(cutCount >= 401 && cutCount <= 403);
            assert.ok(airCount >= 90 && airCount <= 92);
            assert.equal(cutCount + airCount, 493);
            assert.equal(
              await airStore.tryReserveRequest(
                '2027-01',
                'autocomplete_requests',
                1,
              ),
              true,
            );
            assert.equal(
              await airStore.tryReserveRequest(
                '2027-01',
                'autocomplete_requests',
                1,
              ),
              false,
            );
            assert.equal(
              (await store.getMonthlyCounts('2027-01')).autocomplete_requests,
              0,
            );

            await assert.rejects(
              appLogin.query('SELECT * FROM crm_usage.address_quota_groups'),
              { code: '42501' },
            );
            await assert.rejects(
              appLogin.query('UPDATE crm_usage.address_monthly SET count = 0'),
              { code: '42501' },
            );
            const otherAccount = await admin.query(
              'SELECT id FROM crm_usage.address_accounts WHERE company_id = $1',
              [air.companyId],
            );
            await appLogin.query('BEGIN');
            try {
              await appLogin.query(
                `SELECT set_config('crm.identity_issuer','https://test.example',true),
                 set_config('crm.identity_subject','owner',true), set_config('crm.company_id',$1,true)`,
                [cut.companyId],
              );
              await assert.rejects(
                appLogin.query(
                  "SELECT crm_usage.reserve_address_request($1, '2027-01', 'autocomplete_requests', 1000)",
                  [otherAccount.rows[0].id],
                ),
                { code: '42501' },
              );
            } finally {
              await appLogin.query('ROLLBACK');
            }

            await importLogin.query('BEGIN');
            try {
              await importLogin.query(
                "SELECT set_config('crm.company_id',$1,true)",
                [air.companyId],
              );
              await assert.rejects(
                importLogin.query(
                  `INSERT INTO crm_usage.address_monthly
                   (company_id, account_id, month_key, metric, count, updated_at)
                 VALUES ($1, $2, '2027-01', 'place_details_requests', 10, statement_timestamp())`,
                  [air.companyId, otherAccount.rows[0].id],
                ),
                { code: '42501' },
              );
            } finally {
              await importLogin.query('ROLLBACK');
            }
          },
        );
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

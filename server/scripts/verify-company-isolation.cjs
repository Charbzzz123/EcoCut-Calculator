const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const request = require('supertest');
const { Test } = require('@nestjs/testing');
const { ModulesContainer, Reflector } = require('@nestjs/core');
const { PATH_METADATA, METHOD_METADATA } = require('@nestjs/common/constants');
const { RequestMethod } = require('@nestjs/common');
const { CompanyCalendarService } = require('../src/calendar/company-calendar.service.ts');
const { ProductionApiModule } = require('../src/production-api.module.ts');
const { EntraTokenVerifier } = require('../src/auth/entra-token-verifier.ts');
const {
  SYNTHETIC_POSTGRES_POOL,
} = require('../src/postgres/synthetic-postgres.module.ts');
const { API_ACCESS } = require('../src/security/api-access.ts');
const {
  withOwnerCompanyTransaction,
} = require('../src/postgres/company-transaction.ts');
const {
  syncChatPage,
} = require('../src/communications/postgres-chat-writes.ts');

function ownerRoutes(module) {
  const reflector = module.get(Reflector);
  const routes = [];
  for (const item of module.get(ModulesContainer).values()) {
    for (const wrapper of item.controllers.values()) {
      const controller = wrapper.metatype;
      if (!controller) continue;
      const prefix = Reflect.getMetadata(PATH_METADATA, controller) || '';
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const method = controller.prototype[name];
        if (typeof method !== 'function') continue;
        const verb = Reflect.getMetadata(METHOD_METADATA, method);
        if (verb === undefined) continue;
        const access = reflector.getAllAndOverride(API_ACCESS, [
          method,
          controller,
        ]);
        assert.ok(
          ['company-owner', 'authenticated', 'public', 'disabled'].includes(
            access,
          ),
          controller.name + '.' + name + ' needs an access policy',
        );
        if (access === 'public')
          assert.ok(
            (controller.name === 'AppController' && name === 'getHello') ||
              (controller.name === 'HealthController' &&
                prefix === 'health' &&
                ((name === 'live' && Reflect.getMetadata(PATH_METADATA, method) === 'live') ||
                  (name === 'ready' && Reflect.getMetadata(PATH_METADATA, method) === 'ready'))) ||
              (controller.name === 'AuthController' && name === 'verifySignIn'),
            'Unexpected public route ' + controller.name + '.' + name,
          );
        if (access === 'authenticated')
          assert.equal(
            controller.name,
            'CompanyHubController',
            'Only the hub may use identity-only access',
          );
        if (access !== 'company-owner') continue;
        const path = Reflect.getMetadata(PATH_METADATA, method) || '';
        assert.equal(typeof prefix, 'string');
        assert.equal(typeof path, 'string');
        const full = ('/' + [prefix, path].filter(Boolean).join('/'))
          .replace(/\/+/g, '/')
          .replace(/\/$/, '');
        assert.ok(full.includes(':companyId'), full);
        const http = RequestMethod[verb].toLowerCase();
        assert.ok(
          ['get', 'post', 'put', 'patch', 'delete'].includes(http),
          http,
        );
        routes.push({ http, path: full });
      }
    }
  }
  return routes;
}
function expand(path, company) {
  return path.replace(/:[A-Za-z][A-Za-z0-9_]*/g, (p) =>
    p === ':companyId' ? company : '00000000-0000-4000-8000-000000000099',
  );
}
async function verifyCompanyIsolation({
  admin,
  scope,
  ownerId,
  otherCompanyId,
  ownerToken,
  unknownToken,
  applicantToken,
  runtimeUrl,
  restore,
  verifyAuthorization,
}) {
  const pool = new Pool({ connectionString: runtimeUrl, max: 1 });
  let app;
  const otherScope = { ...scope, companyId: otherCompanyId };
  const membership = async (company, revoked) =>
    admin.query(
      'UPDATE crm_access.memberships SET revoked_at=CASE WHEN $3 THEN now() ELSE NULL END WHERE company_id=$1 AND user_id=$2',
      [company, ownerId, revoked],
    );
  try {
    const module = await Test.createTestingModule({
      imports: [ProductionApiModule],
    })
      .overrideProvider(SYNTHETIC_POSTGRES_POOL)
      .useValue(pool)
      .overrideProvider(EntraTokenVerifier)
      .useValue({ verifyAuthorization })
      .overrideProvider(CompanyCalendarService)
      .useValue({
        verifyBooking: () => assert.fail('Calendar verification is disabled in deployment.'),
        deleteVerifiedSyntheticBooking: () => assert.fail('Calendar deletion is disabled in deployment.'),
      })
      .compile();
    app = module.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    const browserEnabled = process.env.ECOGRAND_PG_BROWSER_BOOKING === '1';
    if (browserEnabled) {
      const root = join(__dirname, '../../dist/hub-rehearsal/browser');
      const index = readFileSync(join(root, 'index.html'), 'utf8');
      app.useStaticAssets(root, { index: false });
      app
        .getHttpAdapter()
        .getInstance()
        .get(
          [
            '/',
            '/hub',
            '/hub/callback',
            '/hub/workspace/:companyId/:section',
            '/hub/workspace/:companyId/relationships/:clientId',
          ],
          (_req, res) => res.send(index),
        );
    }
    await app.init();
    const routes = ownerRoutes(module);
    assert.ok(routes.length >= 40, 'Production owner routes must be covered');
    const call = (http, path, token) => {
      const req = request(app.getHttpServer())[http]('/api' + path);
      return token ? req.auth(token, { type: 'bearer' }) : req;
    };
    await call('get', '/auth/proof').expect(401);
    await call('get', '/hub/companies').expect(401);
    // The real global guard must reject every owner route before validation or side effects.
    for (const route of routes) {
      try {
        await call(route.http, expand(route.path, scope.companyId)).expect(401);
      } catch (e) {
        e.message = route.http + ' ' + route.path + ': ' + e.message;
        throw e;
      }
      await call(
        route.http,
        expand(route.path, scope.companyId),
        unknownToken,
      ).expect(403);
      await call(
        route.http,
        expand(route.path, otherCompanyId),
        ownerToken,
      ).expect(403);
    }
    await call(
      'post',
      '/hub/companies/' + otherCompanyId + '/members/' + ownerId + '/revoke',
      ownerToken,
    ).expect(403);
    await admin.query(
      "INSERT INTO crm_access.memberships(company_id,user_id,role) VALUES($1,$2,'owner') ON CONFLICT(company_id,user_id) DO UPDATE SET role='owner',revoked_at=NULL",
      [otherCompanyId, ownerId],
    );
    const categoryPath = (id) =>
      '/inventory/postgres/companies/' + id + '/categories';
    const category = async (company, name) =>
      (
        await call('post', categoryPath(company), ownerToken)
          .send({
            requestId: randomUUID(),
            data: { name, archived: false },
          })
          .expect(201)
      ).body;
    const a = await category(scope.companyId, 'Isolation A');
    const b = await category(otherCompanyId, 'Isolation B');
    const categories = async (company) =>
      (await call('get', categoryPath(company), ownerToken).expect(200)).body;
    assert.ok((await categories(scope.companyId)).some((x) => x.id === a.id));
    assert.ok(!(await categories(scope.companyId)).some((x) => x.id === b.id));
    assert.ok(!(await categories(otherCompanyId)).some((x) => x.id === a.id));
    await call(
      'post',
      '/inventory/postgres/companies/' + scope.companyId + '/items',
      ownerToken,
    )
      .send({
        requestId: randomUUID(),
        data: {
          name: 'Cross-company link',
          tag: '',
          categoryId: b.id,
          tracking: 'quantity',
          status: 'active',
        },
      })
      .expect(400);
    const tables = (
      await admin.query(`SELECT n.nspname AS schema,c.relname AS name,c.relrowsecurity AS enabled,c.relforcerowsecurity AS forced
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname IN ('crm_entries','crm_crew','crm_usage','crm_communications','crm_finance','crm_inventory')
      AND c.relkind='r' AND has_table_privilege('ecogrand_runtime',c.oid,'SELECT')
      AND EXISTS(SELECT FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='company_id' AND NOT a.attisdropped)
      ORDER BY n.nspname,c.relname`)
    ).rows;
    assert.ok(tables.length >= 35);
    await withOwnerCompanyTransaction(pool, scope, 'read', async (c) => {
      for (const table of tables) {
        assert.ok(
          table.enabled && table.forced,
          table.schema + '.' + table.name + ' must force RLS',
        );
        assert.match(table.schema, /^[a-z_]+$/);
        assert.match(table.name, /^[a-z_]+$/);
        const result = await c.query(
          'SELECT count(*)::int AS n FROM "' +
            table.schema +
            '"."' +
            table.name +
            '" WHERE company_id=$1',
          [otherCompanyId],
        );
        assert.equal(
          result.rows[0].n,
          0,
          table.schema + '.' + table.name + ' leaked rows',
        );
      }
    });
    await withOwnerCompanyTransaction(pool, otherScope, 'read', async (c) => {
      for (const table of tables) {
        const result = await c.query(
          'SELECT count(*)::int AS n FROM "' +
            table.schema +
            '"."' +
            table.name +
            '" WHERE company_id=$1',
          [scope.companyId],
        );
        assert.equal(
          result.rows[0].n,
          0,
          table.schema + '.' + table.name + ' leaked rows in reverse',
        );
      }
    });
    console.info(
      'Company isolation checked ' +
        routes.length +
        ' owner routes and ' +
        tables.length +
        ' protected tables.',
    );
    const message = (conversationId, messageId) => ({
      conversationId,
      messageId,
      timestamp: '2026-01-01T12:00:00Z',
      content: 'Synthetic isolation',
      direction: 'inbound',
    });
    await admin.query(
      "INSERT INTO crm_entries.sources(company_id,source_id,snapshot_sha256) VALUES($1,'isolation-b',$2) ON CONFLICT(company_id) DO NOTHING",
      [otherCompanyId, '0'.repeat(64)],
    );
    await admin.query(
      'INSERT INTO crm_communications.sources(company_id,snapshot_sha256) VALUES($1,$2) ON CONFLICT(company_id) DO NOTHING',
      [otherCompanyId, '0'.repeat(64)],
    );
    await syncChatPage(pool, scope, [message('isolation-a', 'message-a')]);
    await syncChatPage(pool, otherScope, [message('isolation-b', 'message-b')]);
    const chats = (id) =>
      '/communications/postgres/companies/' + id + '/chats/conversations';
    await call(
      'get',
      chats(scope.companyId) + '/isolation-a/messages',
      ownerToken,
    ).expect(200);
    await call(
      'get',
      chats(scope.companyId) + '/isolation-b/messages',
      ownerToken,
    ).expect(404);
    const search = (
      await call(
        'get',
        chats(scope.companyId) + '?query=isolation',
        ownerToken,
      ).expect(200)
    ).body;
    assert.ok(search.items.some((x) => x.conversationId === 'isolation-a'));
    assert.ok(!search.items.some((x) => x.conversationId === 'isolation-b'));
    await call(
      'get',
      chats(scope.companyId) + '/isolation-b/client-link',
      ownerToken,
    ).expect(404);
    await call(
      'get',
      '/storage/postgres/companies/' + scope.companyId + '/reconciliation',
      ownerToken,
    ).expect(200);
    await admin.query(
      "UPDATE crm_access.memberships SET role='employee' WHERE company_id=$1 AND user_id=$2",
      [otherCompanyId, ownerId],
    );
    await call('get', categoryPath(otherCompanyId), ownerToken).expect(403);
    await admin.query(
      "UPDATE crm_access.memberships SET role='owner' WHERE company_id=$1 AND user_id=$2",
      [otherCompanyId, ownerId],
    );
    const response = await call(
      'get',
      categoryPath(scope.companyId),
      ownerToken,
    ).expect(200);
    assert.equal(response.headers['cache-control'], 'no-store');
    // Even a user who owns both companies cannot cross the current transaction's RLS scope.
    await withOwnerCompanyTransaction(pool, scope, 'read', async (c) => {
      assert.equal(
        (
          await c.query(
            'SELECT id FROM crm_inventory.categories WHERE company_id=$1',
            [otherCompanyId],
          )
        ).rowCount,
        0,
      );
      assert.equal(
        (
          await c.query(
            'SELECT id FROM crm_inventory.categories WHERE company_id=$1 AND id=$2',
            [scope.companyId, a.id],
          )
        ).rowCount,
        1,
      );
    });
    await assert.rejects(
      withOwnerCompanyTransaction(pool, scope, 'write', (c) =>
        c.query(
          'INSERT INTO crm_inventory.categories(company_id,id,name,actor_id) VALUES($1,$2,$3,$4)',
          [
            otherCompanyId,
            randomUUID(),
            'Forbidden cross-company write',
            ownerId,
          ],
        ),
      ),
      { code: '42501' },
    );
    // A background sync uses the same scoped transaction and must recheck membership.
    if (browserEnabled) {
      const { chromium, expect } = require('@playwright/test');
      await app.listen(0, '127.0.0.1');
      const origin = await app.getUrl();
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext();
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.route('**/*', (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== origin) return route.abort();
          if (!url.pathname.startsWith('/api/')) return route.continue();
          return route.continue({
            headers: {
              ...route.request().headers(),
              authorization: 'Bearer ' + ownerToken,
            },
          });
        });
        await page.goto(origin + '/hub');
        await page
          .getByRole('button', { name: 'Sign in', exact: true })
          .click();
        await page
          .locator('a[href="/hub/workspace/' + scope.companyId + '/clients"]')
          .click();
        await page
          .getByLabel('Company', { exact: true })
          .selectOption(otherCompanyId);
        await page
          .getByRole('link', { name: 'Inventory', exact: true })
          .click();
        await expect(page.getByText('Isolation B')).toBeVisible();
        await expect(page.getByText('Isolation A')).toHaveCount(0);
        await page
          .getByRole('link', { name: 'Workspace', exact: true })
          .click();
        await page.getByRole('link',{name:'Dashboard',exact:true}).click();
        await expect(page.getByRole('heading',{name:'Company dashboard'})).toBeVisible();
        const home = page.getByRole('link', { name: 'Other test company home' });
        await expect(home).toBeVisible();
        await expect(home).toHaveAttribute('href', '/hub/workspace/' + otherCompanyId + '/home');
        await expect(page.getByRole('link',{name:'Finance',exact:true})).toBeVisible();
        await expect(page.getByRole('link',{name:'Inventory',exact:true})).toBeVisible();
        await page.getByRole('link',{name:'Client Book',exact:true}).click();
        await page
          .getByLabel('Company', { exact: true })
          .selectOption(scope.companyId);
        await page
          .getByRole('link', { name: 'Inventory', exact: true })
          .click();
        await expect(page.getByText('Isolation A')).toBeVisible();
        await expect(page.getByText('Isolation B')).toHaveCount(0);
        const completedJob = await require('./verify-hub-dispatch.cjs').verifyHubDispatch(
          page, admin, scope.companyId, otherCompanyId, ownerToken,
        );
        const clients = await require('./verify-company-records.cjs').verifyCompanyRecords({
          page, call, admin, origin, ownerId, ownerToken, membership,
          first: scope.companyId, second: otherCompanyId,
        });
        await require('./verify-client-search-switch.cjs').verifyClientSearchSwitch({
          page, origin, ownerToken, clients,
        });
        await require('./verify-booking-save-switch.cjs').verifyBookingSaveSwitch({
          page, call, admin, origin, ownerToken, clients,
        });
        await require('./verify-repeat-client-work.cjs').verifyRepeatClientWork({
          page, call, admin, origin, ownerToken,
          company: scope.companyId, otherCompany: otherCompanyId,
        });
        await require('./verify-ambiguous-client-work.cjs').verifyAmbiguousClientWork({
          page, call, origin, ownerToken,
          company: scope.companyId, otherCompany: otherCompanyId,
        });
        await require('./verify-opportunity-outcomes.cjs').verifyOpportunityOutcomes({
          page, call, admin, origin, ownerToken, completedJob,
          company: scope.companyId, otherCompany: otherCompanyId,
        });
        await require('./verify-linked-booking-follow-up.cjs').verifyLinkedBookingFollowUp({
          page, call, admin, origin, ownerToken,
          company: scope.companyId, otherCompany: otherCompanyId,
        });
        await require('./verify-dispatch-zones-crews.cjs').verifyDispatchZonesAndCrews({
          browser, call, admin, origin, ownerToken,
          company: scope.companyId, otherCompany: otherCompanyId,
        });
        if (restore) {
          await require('./verify-operating-day-restore.cjs').verifyOperatingDayRestore({
            ...restore, pool, scope, otherScope, runtimeUrl,
          });
        }
        await require('./verify-pending-lead-switch.cjs').verifyPendingLeadSwitch({
          page, admin, origin, ownerToken, first: scope.companyId, second: otherCompanyId,
        });
        await require('./verify-hub-access.cjs').verifyHubAccess({
          browser, origin, admin, ownerId, ownerToken, applicantToken,
          companyId: otherCompanyId, otherCompanyId: scope.companyId, client: 'Retryproof',
        });
        assert.deepEqual(errors, []);
        await page.close();
      } finally {
        await browser.close();
      }
    }
    await membership(otherCompanyId, true);
    await assert.rejects(syncChatPage(pool, otherScope, []), { status: 403 });
    await membership(scope.companyId, true);
    for (const route of routes)
      await call(
        route.http,
        expand(route.path, scope.companyId),
        ownerToken,
      ).expect(403);
    await assert.rejects(
      withOwnerCompanyTransaction(pool, scope, 'read', () => Promise.resolve()),
      { status: 403 },
    );
    await membership(scope.companyId, false);
    await call('get', categoryPath(scope.companyId), ownerToken).expect(200);
    // max=1 forces reuse after successful and rolled-back transactions.
    const clean = (
      await pool.query(
        "SELECT current_setting('crm.company_id',true) AS company,current_setting('crm.identity_subject',true) AS subject,current_user AS role",
      )
    ).rows[0];
    assert.ok(!clean.company && !clean.subject);
    assert.notEqual(clean.role, 'ecogrand_runtime');
    await call('get', '/communications/chats', ownerToken).expect(404);
  } finally {
    await admin.query(
      'UPDATE crm_access.memberships SET revoked_at=NULL WHERE company_id=$1 AND user_id=$2',
      [scope.companyId, ownerId],
    );
    await admin.query(
      'DELETE FROM crm_access.memberships WHERE company_id=$1 AND user_id=$2',
      [otherCompanyId, ownerId],
    );
    if (app) await app.close();
    else await pool.end();
  }
}
module.exports = { verifyCompanyIsolation };

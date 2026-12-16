import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { environment } from '../src/environments/environment.development';

async function useSyntheticSession(page: Page) {
  // Use the installed MSAL version's session cache format with a fake account and token.
  const { clientId, apiScope, knownAuthority } = environment.entra;
  const tenant = 'synthetic-tenant';
  const accountId = `synthetic-owner.${tenant}`;
  const accountKey = `msal.3|${accountId}|${knownAuthority}|${tenant}`;
  const tokenKey = `msal.3|${accountId}|${knownAuthority}|accesstoken|${clientId}|${tenant}|${apiScope}|`;
  const now = Math.floor(Date.now() / 1000);
  const values = {
    'msal.3.account.keys': [accountKey],
    [`msal.3.token.keys.${clientId}`]: { idToken: [], accessToken: [tokenKey], refreshToken: [] },
    [accountKey]: {
      homeAccountId: accountId,
      environment: knownAuthority,
      realm: tenant,
      localAccountId: 'synthetic-owner',
      username: 'owner@example.test',
      authorityType: 'MSSTS',
      lastUpdatedAt: String(now),
    },
    [tokenKey]: {
      homeAccountId: accountId,
      environment: knownAuthority,
      realm: tenant,
      credentialType: 'AccessToken',
      clientId,
      secret: 'synthetic-playwright-token',
      target: apiScope,
      tokenType: 'Bearer',
      cachedAt: String(now),
      lastUpdatedAt: String(now),
      expiresOn: String(now + 3600),
    },
  };
  await page.addInitScript((fixture) => {
    for (const [key, value] of Object.entries(fixture)) {
      sessionStorage.setItem(key, JSON.stringify(value));
    }
  }, values);
  await page.route(`https://${knownAuthority}/**`, async (route) => {
    if (!route.request().url().includes('/.well-known/openid-configuration')) {
      await route.abort();
      return;
    }
    const issuer = `https://${knownAuthority}/${tenant}`;
    await route.fulfill({
      json: {
        issuer: `${issuer}/v2.0`,
        authorization_endpoint: `${issuer}/oauth2/v2.0/authorize`,
        token_endpoint: `${issuer}/oauth2/v2.0/token`,
        end_session_endpoint: `${issuer}/oauth2/v2.0/logout`,
        jwks_uri: `${issuer}/discovery/v2.0/keys`,
      },
    });
  });
  await page.route('**/api/auth/proof', async (route) => {
    expect(route.request().headers()['authorization']).toBe('Bearer synthetic-playwright-token');
    await route.fulfill({ json: { verified: true } });
  });
}

test('PostgreSQL Chats uses the selected company for inbox, search and thread reads', async ({
  page,
}) => {
  await useSyntheticSession(page);
  const companyId = '7244c269-4809-437a-a98f-0cabf53de48e';
  const deniedCompanyId = '0fb6b461-229f-4b72-ab5a-66db22f39de0';
  const legacyRequests: string[] = [];
  const readRequests: unknown[] = [];
  let readSaved = false;
  let clientLinkSaved = false;
  const clientLinkRequests: unknown[] = [];
  let clientSummaryAvailable = true;
  const unlinkedQueries: { query: string | null; offset: string | null }[] = [];
  const clientId = 'a'.repeat(64);
  await page.route('**/api/communications/chats/**', async (route) => {
    legacyRequests.push(route.request().url());
    await route.abort();
  });
  await page.route('**/api/entries/clients/**', async (route) => {
    legacyRequests.push(route.request().url());
    await route.abort();
  });
  await page.route('**/api/clients/postgres/companies/*/*/summary', async (route) => {
    expect(route.request().headers()['authorization']).toBe('Bearer synthetic-playwright-token');
    expect(new URL(route.request().url()).pathname).toBe(
      `/api/clients/postgres/companies/${companyId}/${clientId}/summary`,
    );
    if (!clientSummaryAvailable) {
      await route.fulfill({ status: 404, json: {} });
      return;
    }
    await route.fulfill({
      json: {
        clientId,
        fullName: 'Synthetic Linked Client',
        address: 'Example Site',
        jobsCount: 2,
        lastJobDate: '2026-01-02T12:00:00Z',
        nextJobDate: null,
      },
    });
  });
  await page.route('**/api/clients/postgres/companies/*?**', async (route) => {
    const url = new URL(route.request().url());
    expect(url.pathname).toBe(`/api/clients/postgres/companies/${companyId}`);
    expect(url.searchParams.get('q')).toBe('synthetic');
    expect(route.request().headers()['authorization']).toBe('Bearer synthetic-playwright-token');
    await route.fulfill({
      json: {
        records: [{ clientId, fullName: 'Synthetic Linked Client', address: 'Example Site' }],
        nextCursor: null,
      },
    });
  });
  await page.route('**/api/communications/postgres/companies/*/chats/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    expect(request.headers()['authorization']).toBe('Bearer synthetic-playwright-token');
    if (url.pathname.includes(deniedCompanyId)) {
      await route.fulfill({ status: 403, json: {} });
      return;
    }
    expect(url.pathname).toContain(companyId);
    if (url.pathname.endsWith('/client-link')) {
      expect(url.pathname).toContain('/conversations/unlinked-thread/client-link');
      expect(request.method()).toBe('PUT');
      clientLinkRequests.push(request.postDataJSON());
      if (clientLinkRequests.length === 1) {
        await route.fulfill({ status: 409, json: {} });
      } else {
        clientLinkSaved = true;
        await route.fulfill({ status: 204 });
      }
      return;
    }
    if (url.pathname.endsWith('/conversations/unlinked')) {
      expect(request.method()).toBe('GET');
      const query = url.searchParams.get('query');
      const offset = url.searchParams.get('offset');
      unlinkedQueries.push({ query, offset });
      const items =
        query === 'no unlinked match' || clientLinkSaved
          ? []
          : [
              {
                conversationId: offset === '0' ? 'unlinked-thread' : 'older-unlinked-thread',
                quoContactId: 'unlinked-contact',
                displayName: offset === '0' ? 'Unlinked fixture' : 'Older unlinked fixture',
                participantPhone: null,
                lastMessageAt: null,
                unreadCount: 0,
              },
            ];
      await route.fulfill({
        json: { items, total: items.length ? 2 : 0, limit: 40, offset: Number(offset) },
      });
      return;
    }
    const conversationId = 'fixture-thread';
    if (url.pathname.endsWith('/read')) {
      expect(request.method()).toBe('PUT');
      expect(url.pathname).toContain(`/conversations/${conversationId}/read`);
      readRequests.push(request.postDataJSON());
      if (readRequests.length === 1) {
        await route.fulfill({ status: 503, json: {} });
      } else {
        readSaved = true;
        await route.fulfill({ status: 204 });
      }
      return;
    }
    expect(request.method()).toBe('GET');
    if (url.pathname.endsWith('/messages')) {
      const viewedId = url.pathname.split('/').at(-2);
      expect([conversationId, 'unlinked-thread']).toContain(viewedId);
      await route.fulfill({
        json: {
          conversationId: viewedId,
          total: 1,
          limit: 80,
          offset: 0,
          items: [
            {
              messageId: 'message',
              conversationId: viewedId,
              direction: 'inbound',
              content:
                viewedId === 'unlinked-thread'
                  ? 'Unlinked thread message'
                  : 'Synthetic PostgreSQL message',
              from: null,
              to: null,
              createdAt: '2026-01-04T12:00:00Z',
            },
          ],
        },
      });
      return;
    }
    const query = url.searchParams.get('query');
    const items =
      query === 'no match'
        ? []
        : [
            {
              conversationId,
              linkedClientId: clientId,
              displayName: 'PostgreSQL fixture',
              participantPhone: null,
              lastMessageAt: null,
              lastMessagePreview: null,
              lastMessageDirection: 'inbound',
              unreadCount: readSaved ? 1 : 2,
            },
          ];
    await route.fulfill({ json: { items, total: items.length, limit: 40, offset: 0 } });
  });

  await page.goto('/auth/test');
  await expect(page.getByRole('heading', { name: 'Test company bookings' })).toBeVisible();
  await page.goto(`/communications/chats/postgres/${companyId}`);
  await expect(page.getByRole('heading', { name: 'Chats', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sync Quo chats' })).toHaveCount(0);
  await page.getByRole('button', { name: /PostgreSQL fixture/ }).click();
  await expect(page.getByText('Synthetic PostgreSQL message')).toBeVisible();
  expect(readRequests).toEqual([]);
  await expect(page.getByRole('region', { name: 'Linked client context' })).toContainText(
    'Synthetic Linked Client',
  );
  await expect(page.getByRole('link', { name: 'Open client book' })).toHaveCount(0);
  const markRead = page.getByRole('button', { name: 'Mark viewed messages as read' });
  const thread = page.getByRole('button', { name: /PostgreSQL fixture/ });
  await expect(thread.locator('.unread-pill')).toHaveText('2');
  await markRead.click();
  await expect(page.getByRole('alert')).toContainText('Unable to confirm the read position');
  await expect(thread.locator('.unread-pill')).toHaveText('2');
  await markRead.click();
  await expect(thread.locator('.unread-pill')).toHaveText('1');
  await expect(page.getByText('Synthetic PostgreSQL message')).toBeVisible();
  expect(readRequests).toEqual([{ messageId: 'message' }, { messageId: 'message' }]);
  const search = page.getByRole('searchbox', { name: 'Search chats' });
  await search.fill('no match');
  await expect(page.getByRole('button', { name: /PostgreSQL fixture/ })).toHaveCount(0);
  await expect(page.getByText('Synthetic PostgreSQL message')).toHaveCount(0);
  await search.fill('PostgreSQL');
  await expect(page.getByRole('button', { name: /PostgreSQL fixture/ })).toBeVisible();

  clientSummaryAvailable = false;
  await thread.click();
  await expect(page.getByText('Linked client details are unavailable.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Linked client context' })).toHaveCount(0);
  await expect(page.getByText('Synthetic PostgreSQL message')).toBeVisible();

  await page.getByRole('button', { name: 'Unlinked chats' }).click();
  await expect(page.getByRole('button', { name: 'Unlinked chats' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('button', { name: /Unlinked fixture/ })).toBeVisible();
  await expect(page.getByText('Synthetic PostgreSQL message')).toHaveCount(0);
  expect(unlinkedQueries).toContainEqual({ query: 'PostgreSQL', offset: '0' });
  await page.getByRole('button', { name: /Unlinked fixture/ }).click();
  await expect(page.getByText('Unlinked thread message')).toBeVisible();
  await page.getByRole('button', { name: 'Load older conversations' }).click();
  await expect(page.getByRole('button', { name: /Older unlinked fixture/ })).toBeVisible();
  expect(unlinkedQueries).toContainEqual({ query: 'PostgreSQL', offset: '1' });
  await search.fill('no unlinked match');
  await expect(page.getByText('No unlinked conversations match this view.')).toBeVisible();
  await search.fill('PostgreSQL');
  await page.getByRole('button', { name: /^Unlinked fixture/ }).click();
  await page.getByRole('searchbox', { name: 'Search company clients' }).fill('synthetic');
  await page.getByRole('button', { name: 'Search clients' }).click();
  await page.getByRole('button', { name: /Synthetic Linked Client · Example Site/ }).click();
  expect(clientLinkRequests).toEqual([]);
  const linkClient = page.getByRole('button', {
    name: 'Link Synthetic Linked Client',
    exact: true,
  });
  await linkClient.click();
  await expect(page.getByRole('alert')).toContainText('already has a link');
  await expect(page.getByText('Unlinked thread message')).toBeVisible();
  await linkClient.click();
  await expect(page.getByText('No unlinked conversations match this view.')).toBeVisible();
  await expect(page.getByText('Unlinked thread message')).toHaveCount(0);
  expect(clientLinkRequests).toEqual([{ clientId }, { clientId }]);

  await page.getByRole('button', { name: 'All chats' }).click();
  await expect(thread).toBeVisible();

  await page.goto(`/communications/chats/postgres/${deniedCompanyId}`);
  await expect(page.getByRole('alert')).toContainText('Unable to load chat conversations');
  await expect(page.getByRole('button', { name: /PostgreSQL fixture/ })).toHaveCount(0);
  expect(legacyRequests).toEqual([]);
});

test('PostgreSQL Chats removes only a confirmed, current rehearsal link', async ({ page }) => {
  await useSyntheticSession(page);
  const companyId = '7244c269-4809-437a-a98f-0cabf53de48e';
  const runtimeClient = 'a'.repeat(64);
  const importedClient = 'b'.repeat(64);
  const originalRevision = '43378066-ad5c-40a0-89d8-60b781bf0740';
  const replacementRevision = '10cf8681-9110-408e-aaca-efedf8b2c4cf';
  let revision = originalRevision;
  let linked = true;
  const deletes: string[] = [];

  await page.route('**/api/clients/postgres/companies/*/*/summary', async (route) => {
    const url = new URL(route.request().url());
    const clientId = url.pathname.split('/').at(-2);
    expect(url.pathname).toContain(companyId);
    await route.fulfill({
      json: {
        clientId,
        fullName: clientId === importedClient ? 'Imported Client' : 'Rehearsal Client',
        address: 'Example Site',
        jobsCount: 0,
        lastJobDate: null,
        nextJobDate: null,
      },
    });
  });

  await page.route('**/api/communications/postgres/companies/*/chats/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    expect(pathname).toContain(companyId);
    expect(request.headers()['authorization']).toBe('Bearer synthetic-playwright-token');
    if (pathname.endsWith('/client-link')) {
      const imported = pathname.includes('/imported-thread/');
      if (request.method() === 'GET') {
        await route.fulfill({
          json: imported
            ? { clientId: importedClient, source: 'imported', revision: null }
            : { clientId: runtimeClient, source: 'runtime', revision },
        });
        return;
      }
      expect(request.method()).toBe('DELETE');
      expect(pathname).toContain('/runtime-thread/');
      const expectedRevision = request.headers()['if-match'];
      deletes.push(expectedRevision);
      if (expectedRevision !== `"${revision}"`) {
        await route.fulfill({ status: 412, json: {} });
      } else {
        linked = false;
        await route.fulfill({ status: 204 });
      }
      return;
    }
    expect(request.method()).toBe('GET');
    if (pathname.endsWith('/messages')) {
      const conversationId = pathname.split('/').at(-2);
      await route.fulfill({
        json: {
          conversationId,
          items: [
            {
              messageId: 'preserved-message',
              conversationId,
              direction: 'inbound',
              content: 'Message still available',
              createdAt: '2026-01-04T12:00:00Z',
            },
          ],
          total: 1,
          limit: 80,
          offset: 0,
        },
      });
      return;
    }
    const runtimeThread = {
      conversationId: 'runtime-thread',
      displayName: 'Rehearsal thread',
      linkedClientId: linked ? runtimeClient : null,
      unreadCount: 0,
    };
    const items = pathname.endsWith('/unlinked')
      ? linked
        ? []
        : [runtimeThread]
      : [
          runtimeThread,
          {
            conversationId: 'imported-thread',
            displayName: 'Imported thread',
            linkedClientId: importedClient,
            unreadCount: 0,
          },
        ];
    await route.fulfill({ json: { items, total: items.length, limit: 40, offset: 0 } });
  });

  await page.goto('/auth/test');
  await expect(page.getByRole('heading', { name: 'Test company bookings' })).toBeVisible();
  await page.goto(`/communications/chats/postgres/${companyId}`);
  const review = page.getByRole('button', { name: 'Review client link' });
  const confirm = page.getByRole('button', { name: 'Confirm unlink' });
  const clientCard = page.getByRole('region', { name: 'Linked client context' });
  await page.getByRole('button', { name: /Imported thread/ }).click();
  await review.click();
  await expect(page.getByText('Imported client links are protected')).toBeVisible();
  await expect(confirm).toHaveCount(0);

  await page.getByRole('button', { name: /Rehearsal thread/ }).click();
  await review.click();
  await expect(page.getByText('Remove the link to Rehearsal Client?')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  expect(deletes).toEqual([]);

  await review.click();
  await expect(confirm).toBeVisible();
  revision = replacementRevision;
  await confirm.click();
  await expect(clientCard.getByRole('alert')).toContainText('The client link changed');
  await expect(confirm).toHaveCount(0);
  await expect(clientCard).toContainText('Rehearsal Client');
  expect(deletes).toEqual([`"${originalRevision}"`]);

  await review.click();
  await confirm.click();
  await expect(clientCard).toHaveCount(0);
  await expect(page.getByText('Message still available')).toBeVisible();
  expect(deletes).toEqual([`"${originalRevision}"`, `"${replacementRevision}"`]);
  await page.getByRole('button', { name: 'Unlinked chats' }).click();
  await expect(page.getByRole('button', { name: /Rehearsal thread/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Imported thread/ })).toHaveCount(0);
});

test('local Entra sign-in check is clear and limited to the proof endpoint', async ({ page }) => {
  await page.goto('/auth/test');

  await expect(page.getByRole('heading', { name: 'Sign-in connection' })).toBeVisible();
  await expect(page.getByText('Signing in only verifies your session.')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Ready to sign in.');
  await expect(page.getByRole('button', { name: 'Sign in with Entra' })).toBeVisible();
  await expect(page.getByText('No customer records are accessed')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Test company bookings' })).toHaveCount(0);
});

test('a verified owner can page through bookings and switching companies clears the previous results', async ({
  page,
}) => {
  await useSyntheticSession(page);
  const companyId = '7244c269-4809-437a-a98f-0cabf53de48e';
  const otherCompanyId = '0fb6b461-229f-4b72-ab5a-66db22f39de0';
  const requests: string[] = [];
  await page.route('**/api/calendar/postgres/companies/*/local-bookings?*', async (route) => {
    expect(route.request().headers()['authorization']).toBe('Bearer synthetic-playwright-token');
    const url = new URL(route.request().url());
    requests.push(url.pathname);
    expect(url.searchParams.get('timeMin')).toBe('2026-12-10T00:00:00.000Z');
    expect(url.searchParams.get('timeMax')).toBe('2026-12-12T00:00:00.000Z');
    if (url.pathname.includes(otherCompanyId)) {
      await route.fulfill({ status: 403, json: {} });
      return;
    }
    const second = url.searchParams.get('after') === 'job-1';
    await route.fulfill({
      json: {
        records: [
          {
            entryId: second ? 'job-2' : 'job-1',
            start: '2026-12-10T14:00:00.000Z',
            end: '2026-12-10T15:30:00.000Z',
            revision: '1',
          },
        ],
        nextCursor: second ? null : 'job-1',
      },
    });
  });

  await page.goto('/auth/test');
  await expect(page.getByText('API verified your sign-in')).toBeVisible();
  const panel = page.getByRole('region', { name: 'Test company bookings' });
  await expect(panel).toBeVisible();
  const company = panel.getByRole('textbox', { name: 'Test company ID' });
  const load = panel.getByRole('button', { name: 'Load bookings', exact: true });
  await expect(company).toBeVisible();
  expect(requests).toEqual([]);
  await load.click();
  await expect(panel.getByRole('alert')).toHaveText('Enter a valid test company ID.');
  expect(requests).toEqual([]);

  await company.fill(companyId);
  await panel.getByLabel('From').fill('2026-12-10');
  await panel.getByLabel('Through').fill('2026-12-11');
  await load.click();
  await expect(panel.getByText('job-1')).toBeVisible();
  await panel.getByRole('button', { name: 'Load more bookings' }).click();
  await expect(panel.getByRole('listitem')).toHaveCount(2);
  await expect(panel.getByText('job-2')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Load more bookings' })).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(panel.getByRole('listitem')).toHaveCount(2);
  expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(375);

  await company.fill(otherCompanyId);
  await expect(panel.getByRole('listitem')).toHaveCount(0);
  await load.click();
  await expect(panel.getByRole('alert')).toHaveText(
    'Your test account does not have owner access to this company.',
  );
  await expect(panel.getByRole('listitem')).toHaveCount(0);
  expect(requests).toHaveLength(3);
});

test('editing the company cancels an in-flight booking read', async ({ page }) => {
  await useSyntheticSession(page);
  const path = '**/api/calendar/postgres/companies/*/local-bookings?*';
  let finishRequest!: () => void;
  const holdRequest = new Promise<void>((resolve) => {
    finishRequest = resolve;
  });
  await page.route(path, async (route) => {
    await holdRequest;
    await route.abort();
  });
  try {
    await page.goto('/auth/test');
    const panel = page.getByRole('region', { name: 'Test company bookings' });
    const company = panel.getByRole('textbox', { name: 'Test company ID' });
    await company.fill('7244c269-4809-437a-a98f-0cabf53de48e');
    const pending = page.waitForRequest(path);
    await panel.getByRole('button', { name: 'Load bookings', exact: true }).click();
    const request = await pending;
    await expect(panel.getByRole('status')).toHaveText('Loading bookings…');

    const cancelled = page.waitForEvent('requestfailed', {
      predicate: (failed) => failed === request,
    });
    await company.fill('0fb6b461-229f-4b72-ab5a-66db22f39de0');
    await cancelled;
    await expect(panel.getByRole('status')).toHaveCount(0);
    await expect(panel.getByRole('alert')).toHaveCount(0);
    await expect(panel.getByRole('listitem')).toHaveCount(0);
  } finally {
    finishRequest();
  }
});

test('held Broadcast inventory pages and retries without falling back to Broadcast sending', async ({
  page,
}) => {
  await useSyntheticSession(page);
  const companyId = '7244c269-4809-437a-a98f-0cabf53de48e';
  const otherCompanyId = '0fb6b461-229f-4b72-ab5a-66db22f39de0';
  const legacyRequests: string[] = [];
  const offsets: number[] = [];
  let failNextPage = true;

  await page.route('**/api/communications/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!url.pathname.endsWith('/held-dispatches')) {
      legacyRequests.push(request.url());
      await route.abort();
      return;
    }
    expect(request.method()).toBe('GET');
    expect(request.headers()['authorization']).toBe('Bearer synthetic-playwright-token');
    expect(url.searchParams.get('limit')).toBe('30');
    if (url.pathname.includes(otherCompanyId)) {
      await route.fulfill({ status: 403, json: {} });
      return;
    }
    expect(url.pathname).toBe(
      `/api/communications/postgres/companies/${companyId}/held-dispatches`,
    );
    const offset = Number(url.searchParams.get('offset'));
    offsets.push(offset);
    if (offset === 30 && failNextPage) {
      failNextPage = false;
      await route.fulfill({ status: 503, json: {} });
      return;
    }
    const campaignIds =
      offset === 0 ? Array.from({ length: 30 }, (_, i) => `campaign-${i + 1}`) : ['campaign-31'];
    await route.fulfill({
      json: {
        items: campaignIds.map((campaignId) => ({ campaignId })),
        total: 31,
        limit: 30,
        offset,
      },
    });
  });

  await page.goto('/auth/test');
  await expect(page.getByRole('heading', { name: 'Test company bookings' })).toBeVisible();
  await page.goto(`/communications/broadcast/postgres/${companyId}/held`);
  await expect(page.getByRole('heading', { name: 'Held Broadcast campaigns' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Total held campaigns: 31');
  await expect(page.getByRole('list', { name: 'Campaign IDs' }).getByRole('listitem')).toHaveCount(
    30,
  );
  await expect(page.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not load held campaigns');
  await expect(page.getByRole('list', { name: 'Campaign IDs' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('listitem')).toHaveText('campaign-31');
  await expect(page.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await page.getByRole('button', { name: 'Previous page' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(30);
  expect(offsets).toEqual([0, 30, 30, 0]);

  await page.goto(`/communications/broadcast/postgres/${otherCompanyId}/held`);
  await expect(page.getByRole('alert')).toHaveText(
    'An active owner membership is required for this company.',
  );
  await expect(page.getByRole('listitem')).toHaveCount(0);
  expect(legacyRequests).toEqual([]);
});

test('storage reconciliation exports the full company report and clears it when access is denied', async ({
  page,
}) => {
  await useSyntheticSession(page);
  const companyId = '7244c269-4809-437a-a98f-0cabf53de48e';
  const deniedCompanyId = '0fb6b461-229f-4b72-ab5a-66db22f39de0';
  const report = {
    companyId,
    addresses: { accounts: 1, counterRows: 3, importedAccounts: 1, importedCounterRows: 2 },
    entries: {
      importRecorded: true,
      clients: 2,
      opportunities: 4,
      bookedJobs: 1,
      acceptedQuoteCents: '900719925474099311',
      acceptedQuotesNeedingReview: 1,
      bookingFingerprint: 'f'.repeat(64),
    },
    crew: { importRecorded: false, roster: 0, assignments: 0, totalHours: '0.000' },
    communications: {
      importRecorded: true,
      conversations: 1,
      importedSuppressions: 2,
      runtimeSuppressions: 3,
      heldDispatches: 1,
    },
  };
  let requests = 0;
  await page.route('**/api/storage/postgres/companies/*/reconciliation', async (route) => {
    const request = route.request();
    expect(request.method()).toBe('GET');
    expect(request.headers()['authorization']).toBe('Bearer synthetic-playwright-token');
    const path = new URL(request.url()).pathname;
    if (path.includes(deniedCompanyId)) {
      await route.fulfill({ status: 403, json: {} });
      return;
    }
    expect(path).toBe(`/api/storage/postgres/companies/${companyId}/reconciliation`);
    requests += 1;
    await route.fulfill(requests === 1 ? { status: 503, json: {} } : { json: report });
  });

  await page.goto('/auth/test');
  await expect(page.getByRole('heading', { name: 'Test company bookings' })).toBeVisible();
  await page.goto(`/storage/postgres/${companyId}/reconciliation`);
  await expect(page.getByRole('alert')).toContainText('Could not load the report');
  const downloadButton = page.getByRole('button', { name: 'Download report (JSON)' });
  await expect(downloadButton).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('region', { name: 'Address usage' })).toContainText(
    'Recorded account imports',
  );
  await expect(page.getByRole('region', { name: 'Entries' })).toContainText('900719925474099311');
  await expect(page.getByRole('region', { name: 'Crew' })).toContainText('No import recorded');
  await expect(page.getByRole('region', { name: 'Crew' })).toContainText('0.000');
  await expect(page.getByRole('link', { name: 'View held campaigns' })).toHaveAttribute(
    'href',
    `/communications/broadcast/postgres/${companyId}/held`,
  );
  const downloadEvent = page.waitForEvent('download');
  await downloadButton.click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe(`reconciliation-${companyId}.json`);
  expect(JSON.parse(await readFile(await download.path(), 'utf8'))).toEqual(report);

  await page.goto(`/storage/postgres/${deniedCompanyId}/reconciliation`);
  await expect(page.getByRole('alert')).toContainText('An active owner membership is required');
  await expect(downloadButton).toHaveCount(0);
  await expect(page.getByText('900719925474099311', { exact: true })).toHaveCount(0);
});

import { expect, test, type Page } from '@playwright/test';
import { backendUrl, seedEntry } from './support';

const defaultApiUsage = {
  month: '2026-09',
  requests: 250,
  successes: 246,
  failures: 4,
  rateLimited: 0,
  monthlyLimit: 1000,
  percentUsed: 25,
  warningLevel: 'normal',
  autoPauseEnabled: false,
  paused: false,
  configurationError: null,
};

async function mockChats(
  page: Page,
  linkedClientId: string | null = null,
  apiUsage = defaultApiUsage,
  providerStatus = {
    configured: true,
    connected: true,
    details: 'Connection successful.',
  },
) {
  const conversations = [
    {
      conversationId: 'conv-alex',
      linkedClientId,
      displayName: 'Playwright Client',
      participantPhone: '+15145550123',
      lastMessageAt: '2026-09-30T12:00:00.000Z',
      lastMessagePreview: 'Can you visit tomorrow?',
      lastMessageDirection: 'inbound',
      unreadCount: 1,
    },
    {
      conversationId: 'conv-other',
      linkedClientId: null,
      displayName: 'Other Contact',
      participantPhone: '+15145550999',
      lastMessageAt: '2026-09-29T12:00:00.000Z',
      lastMessagePreview: 'Thanks',
      lastMessageDirection: 'outbound',
      unreadCount: 0,
    },
  ];
  await page.route('**/api/communications/chats/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/health')) {
      await json({
        provider: 'quo',
        configured: providerStatus.configured,
        connected: providerStatus.connected,
        checkedAt: '2026-09-30T12:00:00Z',
        lastSyncAt: '2026-09-30T11:00:00Z',
        rateLimitPerSecond: 10,
        applicationRateLimitPerSecond: 5,
        apiUsage,
        phoneNumber: '+14388007177',
        details: apiUsage.paused
          ? 'Quo API requests are paused at the configured monthly request limit.'
          : providerStatus.details,
        mirror: { conversations: 2, messages: 2, clientLinks: linkedClientId ? 1 : 0, cursors: 1 },
      });
    } else if (path.endsWith('/conversations') || path.endsWith('/search')) {
      const query = (url.searchParams.get('query') ?? '').toLowerCase();
      const filtered = conversations.filter((item) =>
        `${item.displayName} ${item.participantPhone} ${item.lastMessagePreview}`
          .toLowerCase()
          .includes(query),
      );
      await json({ items: filtered, total: filtered.length, limit: 40, offset: 0 });
    } else if (path.endsWith('/messages') && method === 'GET') {
      await json({
        conversationId: 'conv-alex',
        total: 1,
        limit: 80,
        offset: 0,
        items: [
          {
            messageId: 'incoming-1',
            conversationId: 'conv-alex',
            direction: 'inbound',
            content: 'Can you visit tomorrow?',
            from: '+15145550123',
            to: '+14388007177',
            createdAt: '2026-09-30T12:00:00Z',
          },
        ],
      });
    } else if (path.endsWith('/read')) {
      await json({ conversationId: 'conv-alex', unreadCount: 0 });
    } else if (path.endsWith('/sync')) {
      await json({
        mode: 'backfill',
        startedAt: '2026-09-30T12:00:00Z',
        completedAt: '2026-09-30T12:00:01Z',
        durationMs: 1000,
        truncated: false,
        scanned: { conversations: 2, messages: 2 },
        mirrored: { conversations: 2, messages: 2 },
        pages: { conversations: 1, messages: 1 },
        contacts: { scanned: 0, pages: 0, matchedPhoneNumbers: 0 },
        contactCache: {
          reused: true,
          refreshed: false,
          contacts: 2,
          phoneNumbers: 2,
          lastSyncedAt: '2026-09-30T11:00:00Z',
          fresh: true,
        },
        hydrated: { conversationNames: 0 },
        hasMorePages: { contacts: false, conversations: false, messages: false },
        mirror: { conversations: 2, messages: 2, clientLinks: linkedClientId ? 1 : 0, cursors: 1 },
      });
    } else {
      await route.continue();
    }
  });
}

test('chats search, read-only thread, unread clearing, and sync feedback', async ({ page }) => {
  await mockChats(page);
  await page.goto('/communications/chats');
  await expect(page.getByRole('heading', { name: 'Chats' })).toBeVisible();
  await expect(
    page.getByText(
      /Read mirrored Quo conversations in EcoCut\. Broadcast is the only place to send customer SMS\./,
    ),
  ).toBeVisible();
  await expect(page.getByText('Connection successful.')).toBeVisible();
  await expect(page.getByText('Quo API requests this month')).toBeVisible();
  await expect(
    page.locator('.summary-card').filter({ hasText: 'Quo API requests this month' }),
  ).toContainText('250 / 1,000');
  await page.getByRole('searchbox', { name: 'Search chats' }).fill('Playwright');
  await expect(page.locator('.conversation-card')).toHaveCount(1);
  await page.locator('.conversation-card').click();
  await expect(page.getByText('Can you visit tomorrow?').last()).toBeVisible();
  await expect(page.getByText('Chats are read-only in EcoCut.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Reply by SMS' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sync Quo chats' }).first().click();
  await expect(page.getByRole('status')).toContainText('Synced 2 conversation(s)');
});

test('shows the paused state when the configured Quo request cap is reached', async ({ page }) => {
  await mockChats(page, null, {
    ...defaultApiUsage,
    requests: 1000,
    percentUsed: 100,
    warningLevel: 'limit-reached',
    autoPauseEnabled: true,
    paused: true,
  });

  await page.goto('/communications/chats');
  await expect(
    page.getByText(
      'Quo API calls are paused at the monthly request cap. Cached chat history is still available.',
    ),
  ).toBeVisible();
});

test('client book opens the matching chat with client context', async ({ page, request }) => {
  const { client, entry } = await seedEntry(request);
  const clientsResponse = await request.get(`${backendUrl}/entries/clients`);
  const clients = (await clientsResponse.json()) as { clientId: string; email?: string }[];
  const clientId = clients.find((item) => item.email === client.email)?.clientId;
  expect(clientId).toBeTruthy();
  await mockChats(page, clientId);

  await page.goto('/clients');
  await page.getByRole('searchbox', { name: 'Search clients' }).fill(client.lastName);
  await page.getByRole('button', { name: new RegExp(client.fullName) }).click();
  await page
    .getByRole('dialog', { name: client.fullName })
    .getByRole('link', { name: 'Open chat' })
    .click();
  await expect.poll(() => new URL(page.url()).searchParams.get('clientId')).toBe(clientId);
  await expect(page.getByRole('region', { name: 'Linked client context' })).toContainText(
    client.fullName,
  );
  await expect(page.getByRole('heading', { name: 'Playwright Client', exact: true })).toBeVisible();
  await request.delete(`${backendUrl}/entries/${entry.id}`);
});

test('unconfigured Quo state gives an actionable sync failure', async ({ page }) => {
  await page.goto('/communications/chats');
  await expect(page.getByText('Not configured')).toBeVisible();
  await expect(page.getByText('No mirrored Quo conversations yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Sync Quo chats' }).first().click();
  await expect(page.locator('.sync-status--error')).toContainText('Sync failed');
});

const providerFailures = [
  {
    name: 'Quo authentication failure',
    details: 'Quo authentication failed. Check the API key and configured phone number.',
  },
  {
    name: 'Quo rate limiting',
    details:
      'Quo is rate limiting requests. Wait before syncing again. Cached chat history remains available.',
  },
  {
    name: 'Quo provider outage',
    details:
      'Quo is temporarily unavailable. Cached chat history remains available; retry sync later.',
  },
] as const;

for (const failure of providerFailures) {
  test(`keeps cached chats visible during ${failure.name.toLowerCase()}`, async ({ page }) => {
    await mockChats(page, null, defaultApiUsage, {
      configured: true,
      connected: false,
      details: failure.details,
    });

    await page.goto('/communications/chats');

    const providerCard = page.locator('.summary-card').filter({ hasText: 'Provider' });
    await expect(providerCard).toContainText('Needs attention');
    await expect(providerCard).toContainText(failure.details);
    await expect(page.locator('.conversation-card')).toHaveCount(2);
    await page.locator('.conversation-card').first().click();
    await expect(page.getByText('Can you visit tomorrow?').last()).toBeVisible();
  });
}

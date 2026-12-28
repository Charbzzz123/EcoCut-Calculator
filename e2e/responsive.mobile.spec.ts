import { expect, test } from '@playwright/test';
import { mockCalendar } from './support';

test('mobile dashboard and entry dialog remain usable', async ({ page }) => {
  await mockCalendar(page);
  await page.goto('/home');
  const heading = page.getByRole('heading', { name: 'EcoCut Dashboard' });
  await expect(heading).toBeVisible();
  await expect(page.getByText('Development workspace')).toBeVisible();
  const action = page.getByRole('button', { name: /^Start Next Job/ });
  await expect(action).toBeInViewport();
  expect((await action.boundingBox())!.y - (await heading.boundingBox())!.y).toBeLessThan(180);
  await page.getByRole('button', { name: 'Add Entry' }).click();
  await page.getByRole('button', { name: 'Warm Lead' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('First name')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: /^Clients/ }).click();
  await expect(page.getByRole('heading', { name: 'Client book' })).toBeVisible();
});

test('mobile chats switch from inbox to thread and back', async ({ page }) => {
  await page.route('**/api/communications/chats/**', async (route) => {
    const url = route.request().url();
    let body: unknown;
    if (url.includes('/health')) {
      body = {
        provider: 'quo',
        configured: true,
        connected: true,
        checkedAt: new Date().toISOString(),
        lastSyncAt: null,
        rateLimitPerSecond: 10,
        phoneNumber: '+14388007177',
        details: 'Connected',
        mirror: { conversations: 1, messages: 1, clientLinks: 0, cursors: 0 },
      };
    } else if (url.includes('/messages')) {
      body = {
        conversationId: 'mobile-conv',
        total: 1,
        limit: 80,
        offset: 0,
        items: [
          {
            messageId: 'mobile-msg',
            conversationId: 'mobile-conv',
            direction: 'inbound',
            content: 'Mobile message',
            from: '+15145550123',
            to: '+14388007177',
            createdAt: new Date().toISOString(),
          },
        ],
      };
    } else if (url.includes('/read')) {
      body = { conversationId: 'mobile-conv', unreadCount: 0 };
    } else {
      body = {
        items: [
          {
            conversationId: 'mobile-conv',
            linkedClientId: null,
            displayName: 'Mobile Contact',
            participantPhone: '+15145550123',
            lastMessageAt: new Date().toISOString(),
            lastMessagePreview: 'Mobile message',
            lastMessageDirection: 'inbound',
            unreadCount: 1,
          },
        ],
        total: 1,
        limit: 40,
        offset: 0,
      };
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });

  await page.goto('/communications/chats');
  await expect(page.getByRole('button', { name: /Mobile Contact/ })).toBeVisible();
  await page.getByRole('button', { name: /Mobile Contact/ }).click();
  await expect(page.getByText('Mobile message').last()).toBeVisible();
  await page.getByRole('button', { name: 'Back to inbox' }).click();
  await expect(page.getByRole('button', { name: /Mobile Contact/ })).toBeVisible();
});

test('mobile Finance usage cards fit the screen and keep refresh usable', async ({ page }) => {
  await page.route('**/api/addresses/usage', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        monthKey: '2026-12',
        caps: { autocompleteRequests: 1000, placeDetailsRequests: 1000 },
        counts: { autocompleteRequests: 750, placeDetailsRequests: 250 },
        thresholds: { warn75Reached: true, warn90Reached: false, hardStopReached: false },
      }),
    });
  });

  await page.goto('/finances');
  await expect(page.getByRole('heading', { name: 'Address usage', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh usage' })).toBeVisible();
  await expect(page.getByText('Usage is approaching a monthly cap')).toBeVisible();
  expect(await page.locator('body').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
    await page.locator('body').evaluate((element) => element.clientWidth),
  );
});

test('broadcast audience counts remain in the page flow at 320 pixels', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/communications/broadcast');
  const snapshot = page.getByRole('complementary', { name: 'Selection snapshot' });
  await expect(snapshot).toHaveCSS('position', 'static');
  await page.getByRole('checkbox', { name: 'Email only' }).check();
  await expect(page.getByRole('checkbox', { name: 'Email only' })).toBeChecked();
});

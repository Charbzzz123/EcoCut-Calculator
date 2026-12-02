import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types';
import { CommunicationsModule } from '../src/communications/communications.module';
import { EMAIL_PROVIDER } from '../src/communications/providers/email-provider';
import { SMS_PROVIDER } from '../src/communications/providers/sms-provider';
import { QuoChatClientService } from '../src/communications/chats/quo-chat-client.service';

const WEBHOOK_SECRET = 'communications-chats-e2e-secret';
const ORIGINAL_ENV = { ...process.env };

const apiUsage = {
  month: '2026-12',
  requests: 0,
  successes: 0,
  failures: 0,
  rateLimited: 0,
  monthlyLimit: null,
  percentUsed: null,
  warningLevel: 'unconfigured' as const,
  autoPauseEnabled: false,
  paused: false,
  configurationError: null,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));

describe('Communications chats (e2e)', () => {
  const smsSend = jest.fn<Promise<string>, [unknown]>();
  const emailSend = jest.fn<Promise<string>, [unknown]>();
  const quoClient = {
    isConfigured: jest.fn(() => true),
    getFromNumber: jest.fn(() => '+14388007177'),
    getApiUsageSummary: jest.fn(() => apiUsage),
    getProviderLimitPerSecond: jest.fn(() => 10),
    getApplicationLimitPerSecond: jest.fn(() => 5),
    listPhoneNumbers: jest.fn(),
    listContacts: jest.fn(),
    listConversations: jest.fn(),
    listMessages: jest.fn(),
    createContact: jest.fn(),
    updateContact: jest.fn(),
    sendTextMessage: jest.fn(),
  };

  let workspace: string;
  let app: INestApplication<App>;

  const createApp = async (): Promise<INestApplication<App>> => {
    const moduleRef = await Test.createTestingModule({
      imports: [CommunicationsModule],
    })
      .overrideProvider(QuoChatClientService)
      .useValue(quoClient)
      .overrideProvider(EMAIL_PROVIDER)
      .useValue({ send: emailSend })
      .overrideProvider(SMS_PROVIDER)
      .useValue({ send: smsSend })
      .compile();
    const instance = moduleRef.createNestApplication();
    await instance.init();
    return instance;
  };

  beforeEach(async () => {
    workspace = mkdtempSync(join(tmpdir(), 'communications-chats-e2e-'));
    process.env.COMMUNICATIONS_DB_PATH = join(workspace, 'communications.db');
    process.env.QUO_WEBHOOK_SECRET = WEBHOOK_SECRET;
    delete process.env.QUO_API_MONTHLY_REQUEST_LIMIT;
    delete process.env.QUO_API_AUTO_PAUSE_AT_LIMIT;

    jest.clearAllMocks();
    quoClient.listPhoneNumbers.mockResolvedValue({
      data: [{ id: 'number-1', number: '+14388007177' }],
    });
    quoClient.listContacts.mockResolvedValue({
      data: [
        {
          id: 'quo-contact-1',
          name: 'Casey Example',
          phone: '+15145550123',
        },
      ],
      nextPageToken: null,
    });
    quoClient.listConversations.mockResolvedValue({
      data: [
        {
          id: 'conversation-1',
          phoneNumberId: 'number-1',
          participants: ['+15145550123'],
          lastMessageAt: '2026-12-01T14:00:00.000Z',
        },
      ],
      nextPageToken: null,
    });
    quoClient.listMessages.mockResolvedValue({
      data: [
        {
          id: 'message-sync-1',
          conversationId: 'conversation-1',
          from: '+15145550123',
          to: '+14388007177',
          content: 'Please schedule a visit.',
          direction: 'incoming',
          createdAt: '2026-12-01T14:00:00.000Z',
        },
      ],
      nextPageToken: null,
    });
    quoClient.updateContact.mockResolvedValue({
      id: 'quo-contact-1',
      name: 'Casey Example',
      phone: '+15145550123',
    });
    quoClient.createContact.mockResolvedValue({
      id: 'quo-contact-1',
      name: 'Casey Example',
      phone: '+15145550123',
    });
    smsSend.mockResolvedValue('sms-msg-id');
    emailSend.mockResolvedValue('email-msg-id');
    app = await createApp();
  });

  afterEach(async () => {
    await app.close();
    rmSync(workspace, { recursive: true, force: true });
    process.env = { ...ORIGINAL_ENV };
  });

  it('syncs history, links clients, processes signed webhooks once, and keeps chats read-only', async () => {
    const http = request(app.getHttpServer());

    const sync = await http
      .post('/communications/chats/sync')
      .send({ mode: 'backfill' })
      .expect(201);
    expect(sync.body).toMatchObject({
      mode: 'backfill',
      mirrored: { conversations: 1, messages: 1 },
      contacts: { scanned: 1 },
    });
    expect(quoClient.listConversations).toHaveBeenCalledTimes(1);
    expect(quoClient.listMessages).toHaveBeenCalledTimes(1);

    const linked = await http
      .post('/communications/chats/links/client-1')
      .send({ quoContactId: 'quo-contact-1' })
      .expect(201);
    expect(linked.body).toMatchObject({
      clientId: 'client-1',
      quoContactId: 'quo-contact-1',
    });

    const conversations = await http
      .get('/communications/chats/conversations')
      .expect(200);
    const conversationsBody: unknown = conversations.body;
    if (!isRecord(conversationsBody)) {
      throw new Error('Expected conversations response body to be an object.');
    }
    expect(conversationsBody['items']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          conversationId: 'conversation-1',
          linkedClientId: 'client-1',
          displayName: 'Casey Example',
        }),
      ]),
    );

    const webhookPayload = {
      id: 'event-1',
      event: 'message.received',
      data: {
        eventId: 'event-1',
        messageId: 'message-webhook-1',
        conversationId: 'conversation-1',
        timestamp: '2026-12-01T15:00:00.000Z',
        from: '+15145550123',
        content: 'Webhook message.',
      },
    };
    const signature = createHmac('sha256', WEBHOOK_SECRET)
      .update(JSON.stringify(webhookPayload))
      .digest('hex');

    await http
      .post('/communications/chats/webhooks/quo')
      .set('x-webhook-signature', signature)
      .send(webhookPayload)
      .expect(201)
      .then(({ body }) =>
        expect(body).toMatchObject({ accepted: true, duplicate: false }),
      );
    await http
      .post('/communications/chats/webhooks/quo')
      .set('x-webhook-signature', signature)
      .send(webhookPayload)
      .expect(201)
      .then(({ body }) =>
        expect(body).toMatchObject({ accepted: true, duplicate: true }),
      );
    await http
      .post('/communications/chats/webhooks/quo')
      .send(webhookPayload)
      .expect(400);
    await http
      .post('/communications/chats/webhooks/quo')
      .set('x-webhook-signature', 'invalid')
      .send(webhookPayload)
      .expect(400);

    const messages = await http
      .get('/communications/chats/conversations/conversation-1/messages')
      .expect(200);
    const messagesBody: unknown = messages.body;
    if (!isRecord(messagesBody)) {
      throw new Error('Expected messages response body to be an object.');
    }
    expect(messagesBody['items']).toHaveLength(2);
    expect(messagesBody['items']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          messageId: 'message-webhook-1',
          content: 'Webhook message.',
        }),
      ]),
    );

    await http
      .post('/communications/chats/conversations/conversation-1/messages')
      .send({ content: 'This route must not send.' })
      .expect(404);
    expect(smsSend).not.toHaveBeenCalled();
    expect(quoClient.sendTextMessage).not.toHaveBeenCalled();

    await http.delete('/communications/chats/links/client-1').expect(200);
    await http
      .get('/communications/chats/links/client-1')
      .expect(200)
      .then(({ body }) => expect(body).toEqual({}));
  });
});

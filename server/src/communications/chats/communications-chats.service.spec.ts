import { BadRequestException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { CommunicationsChatsService } from './communications-chats.service';
import { QuoApiRequestError } from './quo-chat-client.service';

const ORIGINAL_ENV = { ...process.env };

describe('CommunicationsChatsService', () => {
  const mirror = {
    conversations: 1,
    messages: 2,
    clientLinks: 3,
    cursors: 4,
  } as const;

  const createRepository = () => ({
    getMirrorStats: jest.fn(() => mirror),
    getSyncCursor: jest.fn((key: string) => {
      if (key === 'sync.lastCompletedAt') {
        return '2026-04-23T12:00:00.000Z';
      }
      if (key === 'conversations.lastMessageAt') {
        return '2026-04-23T11:00:00.000Z';
      }
      if (key === 'messages.lastCreatedAt') {
        return '2026-04-23T11:05:00.000Z';
      }
      return null;
    }),
    saveSyncCursor: jest.fn(),
    upsertConversations: jest.fn((items: unknown[]) => items.length),
    upsertMessages: jest.fn((_: string, items: unknown[]) => items.length),
    upsertQuoContacts: jest.fn((items: unknown[]) => items.length),
    listQuoContactLookupRows: jest.fn(() => []),
    getQuoContactCacheStats: jest.fn(() => ({
      contacts: 0,
      phoneNumbers: 0,
      lastSyncedAt: null,
    })),
    markMissingQuoContactsStale: jest.fn(),
    clearMirrorData: jest.fn(),
    listMirrorConversations: jest.fn(() => []),
    countMirrorConversations: jest.fn(() => 0),
    listMirrorMessages: jest.fn(() => []),
    countMirrorMessages: jest.fn(() => 0),
    hasConversation: jest.fn(() => true),
    markConversationRead: jest.fn(),
    getMirrorConversationById: jest.fn(() => null),
    getClientContactLink: jest.fn(() => null),
    getClientLinkByContactId: jest.fn(() => null),
    listClientContactLinks: jest.fn(() => []),
    upsertClientContactLink: jest.fn(),
    removeClientContactLink: jest.fn(),
    listUnlinkedConversations: jest.fn(() => []),
    countUnlinkedConversations: jest.fn(() => 0),
    recordWebhookEvent: jest.fn(() => ({
      inserted: true,
      receivedAt: '2026-04-23T12:30:00.000Z',
    })),
  });

  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    delete process.env.QUO_WEBHOOK_SECRET;
    jest.clearAllMocks();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('returns not configured when QUO credentials are missing', async () => {
    const client = {
      isConfigured: jest.fn(() => false),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => null),
    };
    const repository = createRepository();
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    await expect(service.getProviderHealth()).resolves.toMatchObject({
      provider: 'quo',
      configured: false,
      connected: false,
      phoneNumber: null,
      mirror,
      lastSyncAt: '2026-04-23T12:00:00.000Z',
    });
    expect(client.listPhoneNumbers).not.toHaveBeenCalled();
  });

  it('returns connected status when provider responds', async () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(() =>
        Promise.resolve({
          data: [{ formattedNumber: '(438) 800-7177' }],
        }),
      ),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const repository = createRepository();
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    await expect(service.getProviderHealth()).resolves.toMatchObject({
      provider: 'quo',
      configured: true,
      connected: true,
      phoneNumber: '(438) 800-7177',
      mirror,
      lastSyncAt: '2026-04-23T12:00:00.000Z',
    });
  });

  it('caches successful provider health probes for one minute', async () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(() =>
        Promise.resolve({ data: [{ number: '+14388007177' }] }),
      ),
      getFromNumber: jest.fn(() => '+14388007177'),
      getApiUsageSummary: jest.fn(() => ({
        month: '2026-12',
        requests: 1,
        successes: 1,
        failures: 0,
        rateLimited: 0,
        monthlyLimit: null,
        percentUsed: null,
        warningLevel: 'unconfigured' as const,
        autoPauseEnabled: false,
        paused: false,
        configurationError: null,
      })),
    };
    const repository = createRepository();
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    await service.getProviderHealth();
    const cached = await service.getProviderHealth();

    expect(client.listPhoneNumbers).toHaveBeenCalledTimes(1);
    expect(cached.apiUsage.requests).toBe(1);
  });

  it('does not probe Quo while the monthly request cap is paused', async () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
      getApiUsageSummary: jest.fn(() => ({
        month: '2026-12',
        requests: 100,
        successes: 100,
        failures: 0,
        rateLimited: 0,
        monthlyLimit: 100,
        percentUsed: 100,
        warningLevel: 'limit-reached' as const,
        autoPauseEnabled: true,
        paused: true,
        configurationError: null,
      })),
    };
    const repository = createRepository();
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    const health = await service.getProviderHealth();
    expect(health.connected).toBe(false);
    expect(health.apiUsage).toMatchObject({ requests: 100, paused: true });
    expect(health.details).toContain('paused');
    expect(client.listPhoneNumbers).not.toHaveBeenCalled();
  });

  it('maps auth errors into actionable health details', async () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(() =>
        Promise.reject(new QuoApiRequestError(401, 'Unauthorized')),
      ),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const repository = createRepository();
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    await expect(service.getProviderHealth()).resolves.toMatchObject({
      provider: 'quo',
      configured: true,
      connected: false,
      phoneNumber: '+14388007177',
      details:
        'Quo authentication failed. Check the API key and configured phone number.',
      mirror,
    });
  });

  it('gives actionable health guidance when Quo rate limits requests', async () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(() =>
        Promise.reject(new QuoApiRequestError(429, 'Too many requests')),
      ),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const service = new CommunicationsChatsService(
      client as never,
      createRepository() as never,
    );

    await expect(service.getProviderHealth()).resolves.toMatchObject({
      connected: false,
      details:
        'Quo is rate limiting requests. Wait before syncing again. Cached chat history remains available.',
    });
  });

  it('keeps provider outage details readable without exposing fetch errors', async () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(() =>
        Promise.reject(new Error('fetch failed: socket reset')),
      ),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const service = new CommunicationsChatsService(
      client as never,
      createRepository() as never,
    );

    await expect(service.getProviderHealth()).resolves.toMatchObject({
      connected: false,
      details:
        'Quo is temporarily unavailable. Cached chat history remains available; retry sync later.',
    });
  });

  it('runs incremental mirror sync with cursor filtering', async () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
      listContacts: jest.fn(() =>
        Promise.resolve({
          data: [
            {
              id: 'contact-1',
              defaultFields: {
                company: 'Fresh Client',
                phoneNumbers: [{ value: '+15145550000' }],
              },
            },
          ],
          nextPageToken: null,
        }),
      ),
      listConversations: jest.fn(() =>
        Promise.resolve({
          data: [
            {
              id: 'conv-fresh',
              phoneNumberId: 'PN123',
              participants: ['+15145550000'],
              lastMessageAt: '2026-04-23T12:10:00.000Z',
            },
            {
              id: 'conv-old',
              phoneNumberId: 'PN123',
              participants: ['+15145550001'],
              lastMessageAt: '2026-04-23T10:00:00.000Z',
            },
          ],
          hasNextPage: false,
          nextPageToken: null,
        }),
      ),
      listMessages: jest.fn(() =>
        Promise.resolve({
          data: [
            {
              id: 'msg-fresh',
              createdAt: '2026-04-23T12:11:00.000Z',
            },
            {
              id: 'msg-old',
              createdAt: '2026-04-23T10:55:00.000Z',
            },
          ],
          hasNextPage: false,
          nextPageToken: null,
        }),
      ),
    };
    const repository = createRepository();
    repository.listQuoContactLookupRows.mockReturnValue([
      {
        contact_id: 'contact-1',
        display_name: 'Fresh Client',
        email: null,
        phone: '+15145550000',
        synced_at: '2026-04-23T12:12:00.000Z',
        last_seen_at: '2026-04-23T12:12:00.000Z',
        stale_at: null,
      },
    ]);
    repository.getQuoContactCacheStats.mockReturnValue({
      contacts: 1,
      phoneNumbers: 1,
      lastSyncedAt: '2026-04-23T12:12:00.000Z',
    });
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    const result = await service.syncMirror({
      mode: 'incremental',
      conversationPageSize: 10,
      messagePageSize: 10,
      maxConversations: 20,
    });

    expect(client.listConversations).toHaveBeenCalledWith(undefined, 10);
    expect(client.listContacts).toHaveBeenCalledWith(undefined, 50);
    expect(client.listMessages).toHaveBeenCalledWith(
      {
        id: 'conv-fresh',
        contactEmail: undefined,
        contactId: 'contact-1',
        contactName: 'Fresh Client',
        displayName: 'Fresh Client',
        phoneNumberId: 'PN123',
        participantPhone: '+15145550000',
        participants: ['+15145550000'],
        lastMessageAt: '2026-04-23T12:10:00.000Z',
      },
      undefined,
      10,
    );
    expect(repository.upsertConversations).toHaveBeenCalledWith([
      {
        id: 'conv-fresh',
        contactId: 'contact-1',
        displayName: 'Fresh Client',
        participantPhone: '+15145550000',
        contactName: 'Fresh Client',
        phoneNumberId: 'PN123',
        participants: ['+15145550000'],
        lastMessageAt: '2026-04-23T12:10:00.000Z',
      },
    ]);
    expect(repository.upsertMessages).toHaveBeenCalledWith('conv-fresh', [
      {
        id: 'msg-fresh',
        createdAt: '2026-04-23T12:11:00.000Z',
      },
    ]);
    expect(repository.saveSyncCursor).toHaveBeenCalledWith(
      'conversations.lastMessageAt',
      '2026-04-23T12:10:00.000Z',
    );
    expect(repository.saveSyncCursor).toHaveBeenCalledWith(
      'messages.lastCreatedAt',
      '2026-04-23T12:11:00.000Z',
    );
    expect(repository.saveSyncCursor).toHaveBeenCalledWith(
      'sync.lastCompletedAt',
      result.completedAt,
    );
    expect(result.mirrored).toEqual({ conversations: 1, messages: 1 });
    expect(result.contacts).toEqual({
      scanned: 1,
      pages: 1,
      matchedPhoneNumbers: 1,
    });
    expect(result.contactCache).toMatchObject({
      reused: false,
      refreshed: true,
      contacts: 1,
      phoneNumbers: 1,
    });
    expect(result.hydrated).toEqual({ conversationNames: 1 });
    expect(result.hasMorePages).toEqual({
      contacts: false,
      conversations: false,
      messages: false,
    });
  });

  it('runs reset mode by clearing mirror data before syncing', async () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
      listContacts: jest.fn(() =>
        Promise.resolve({
          data: [],
          nextPageToken: null,
        }),
      ),
      listConversations: jest.fn(() =>
        Promise.resolve({
          data: [],
          hasNextPage: false,
          nextPageToken: null,
        }),
      ),
      listMessages: jest.fn(),
    };
    const repository = createRepository();
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    const result = await service.syncMirror({ mode: 'reset' });

    expect(repository.clearMirrorData).toHaveBeenCalledWith({
      preserveClientLinks: true,
    });
    expect(result.mode).toBe('reset');
  });

  it('hydrates conversation names from fresh cached Quo contacts', async () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
      listContacts: jest.fn(),
      listConversations: jest.fn(() =>
        Promise.resolve({
          data: [
            {
              id: 'conv-fresh',
              participants: ['+15145550000'],
              lastMessageAt: '2026-04-23T12:10:00.000Z',
            },
          ],
          hasNextPage: false,
          nextPageToken: null,
        }),
      ),
      listMessages: jest.fn(() =>
        Promise.resolve({
          data: [],
          hasNextPage: false,
          nextPageToken: null,
        }),
      ),
    };
    const repository = createRepository();
    repository.getQuoContactCacheStats.mockReturnValue({
      contacts: 1,
      phoneNumbers: 1,
      lastSyncedAt: new Date().toISOString(),
    });
    repository.listQuoContactLookupRows.mockReturnValue([
      {
        contact_id: 'contact-1',
        display_name: 'Cached Client',
        email: 'cached@example.com',
        phone: '+15145550000',
        synced_at: new Date().toISOString(),
        last_seen_at: new Date().toISOString(),
        stale_at: null,
      },
    ]);
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    const result = await service.syncMirror({ mode: 'backfill' });

    expect(client.listContacts).not.toHaveBeenCalled();
    expect(repository.upsertConversations).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'conv-fresh',
        contactId: 'contact-1',
        displayName: 'Cached Client',
        contactName: 'Cached Client',
        contactEmail: 'cached@example.com',
      }),
    ]);
    expect(result.contacts).toEqual({
      scanned: 0,
      pages: 0,
      matchedPhoneNumbers: 1,
    });
    expect(result.contactCache).toMatchObject({
      reused: true,
      refreshed: false,
      contacts: 1,
      phoneNumbers: 1,
      fresh: true,
    });
    expect(result.hydrated).toEqual({ conversationNames: 1 });
  });

  it('lists mirrored conversations with unread metadata', () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const repository = createRepository();
    repository.listMirrorConversations.mockReturnValue([
      {
        conversation_id: 'conv-1',
        linked_client_id: 'client-1',
        last_message_at: '2026-04-23T13:00:00.000Z',
        conversation_payload: JSON.stringify({ displayName: 'Karam' }),
        last_read_at: '2026-04-23T12:00:00.000Z',
        last_message_payload: JSON.stringify({
          content: 'Bonjour',
          direction: 'inbound',
          from: '+15145550000',
        }),
        last_message_created_at: '2026-04-23T13:00:00.000Z',
        unread_count: 2,
      },
    ]);
    repository.countMirrorConversations.mockReturnValue(1);
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    expect(
      service.listConversations({ limit: 20, offset: 0, query: 'karam' }),
    ).toEqual({
      items: [
        {
          conversationId: 'conv-1',
          linkedClientId: 'client-1',
          displayName: 'Karam',
          participantPhone: '+15145550000',
          lastMessageAt: '2026-04-23T13:00:00.000Z',
          lastMessagePreview: 'Bonjour',
          lastMessageDirection: 'inbound',
          unreadCount: 2,
        },
      ],
      total: 1,
      limit: 20,
      offset: 0,
    });
    expect(repository.listMirrorConversations).toHaveBeenCalledWith({
      limit: 20,
      offset: 0,
      query: 'karam',
    });
  });

  it('normalizes current Quo conversation and message payload fields', () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const repository = createRepository();
    repository.listMirrorConversations.mockReturnValue([
      {
        conversation_id: 'CN123',
        linked_client_id: null,
        last_message_at: '2026-04-28T23:00:41.510Z',
        conversation_payload: JSON.stringify({
          name: null,
          participants: ['+15145550000'],
          lastActivityAt: '2026-04-28T23:00:41.510Z',
        }),
        last_read_at: null,
        last_message_payload: JSON.stringify({
          text: 'Bonjour',
          direction: 'incoming',
          from: '+15145550000',
          to: ['+14388007177'],
        }),
        last_message_created_at: '2026-04-28T23:00:41.444Z',
        unread_count: 0,
      },
    ]);
    repository.countMirrorConversations.mockReturnValue(1);
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    expect(service.listConversations({ limit: 10, offset: 0 })).toEqual({
      items: [
        {
          conversationId: 'CN123',
          linkedClientId: null,
          displayName: '+15145550000',
          participantPhone: '+15145550000',
          lastMessageAt: '2026-04-28T23:00:41.510Z',
          lastMessagePreview: 'Bonjour',
          lastMessageDirection: 'inbound',
          unreadCount: 0,
        },
      ],
      total: 1,
      limit: 10,
      offset: 0,
    });
  });

  it('lists conversation messages with pagination', () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const repository = createRepository();
    repository.listMirrorMessages.mockReturnValue([
      {
        message_id: 'msg-1',
        conversation_id: 'conv-1',
        created_at: '2026-04-23T13:00:00.000Z',
        payload: JSON.stringify({
          content: 'Allo',
          direction: 'outbound',
          from: '+14388007177',
          to: '+15145550000',
        }),
      },
    ]);
    repository.countMirrorMessages.mockReturnValue(1);
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    expect(
      service.listConversationMessages('conv-1', { limit: 10, offset: 0 }),
    ).toEqual({
      conversationId: 'conv-1',
      items: [
        {
          messageId: 'msg-1',
          conversationId: 'conv-1',
          direction: 'outbound',
          content: 'Allo',
          from: '+14388007177',
          to: '+15145550000',
          createdAt: '2026-04-23T13:00:00.000Z',
        },
      ],
      total: 1,
      limit: 10,
      offset: 0,
    });
  });

  it('marks a mirrored conversation as read', () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const repository = createRepository();
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    expect(
      service.markConversationRead('conv-1', {
        readAt: '2026-04-23T14:00:00.000Z',
      }),
    ).toEqual({
      conversationId: 'conv-1',
      readAt: '2026-04-23T14:00:00.000Z',
    });
    expect(repository.markConversationRead).toHaveBeenCalledWith(
      'conv-1',
      '2026-04-23T14:00:00.000Z',
    );
  });

  it('syncs client contacts by matching existing Quo contact and storing link', async () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
      listContacts: jest.fn(() =>
        Promise.resolve({
          data: [
            {
              id: 'contact-1',
              phone: '+15145550101',
            },
          ],
          hasNextPage: false,
          nextPageToken: null,
        }),
      ),
      updateContact: jest.fn(() => Promise.resolve({ id: 'contact-1' })),
      createContact: jest.fn(),
    };
    const repository = createRepository();
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    await expect(
      service.syncClientContact({
        clientId: 'client-1',
        firstName: 'Karam',
        lastName: 'AbiNassif',
        phone: '(514) 555-0101',
      }),
    ).resolves.toEqual({
      clientId: 'client-1',
      quoContactId: 'contact-1',
      source: 'entries-auto-sync',
      status: 'linked-existing',
    });
    expect(repository.upsertClientContactLink).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: 'client-1',
        quoContactId: 'contact-1',
        source: 'entries-auto-sync',
      }),
    );
    expect(repository.upsertQuoContacts).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'contact-1',
        displayName: 'Karam AbiNassif',
        externalId: 'client-1',
        phones: ['+15145550101'],
      }),
    ]);
    expect(client.createContact).not.toHaveBeenCalled();
  });

  it('skips sync when provider is unconfigured or client has no contact info', async () => {
    const unconfiguredClient = {
      isConfigured: jest.fn(() => false),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => null),
    };
    const repository = createRepository();
    const service = new CommunicationsChatsService(
      unconfiguredClient as never,
      repository as never,
    );

    await expect(
      service.syncClientContact({
        clientId: 'client-1',
        firstName: 'Karam',
      }),
    ).resolves.toEqual({
      clientId: 'client-1',
      quoContactId: null,
      source: 'entries-auto-sync',
      status: 'skipped-unconfigured',
    });
    expect(repository.upsertClientContactLink).not.toHaveBeenCalled();

    const configuredClient = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const configuredService = new CommunicationsChatsService(
      configuredClient as never,
      repository as never,
    );
    await expect(
      configuredService.syncClientContact({
        clientId: 'client-2',
      }),
    ).resolves.toEqual({
      clientId: 'client-2',
      quoContactId: null,
      source: 'entries-auto-sync',
      status: 'skipped-missing-contact-info',
    });
  });

  it('resolves unlinked conversations by creating a client-contact link', async () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
      updateContact: jest.fn(() => Promise.resolve({ id: 'contact-1' })),
    };
    const repository = createRepository();
    repository.getMirrorConversationById.mockReturnValue({
      conversation_id: 'conv-1',
      linked_client_id: 'client-1',
      contact_id: 'contact-1',
      last_message_at: '2026-04-24T12:00:00.000Z',
      conversation_payload: JSON.stringify({
        contactId: 'contact-1',
        displayName: 'Karam',
      }),
      last_read_at: '',
      last_message_payload: JSON.stringify({ direction: 'inbound' }),
      last_message_created_at: '2026-04-24T12:00:00.000Z',
      unread_count: 1,
    });
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    await expect(
      service.resolveUnlinkedConversation('conv-1', {
        clientId: 'client-1',
      }),
    ).resolves.toMatchObject({
      conversationId: 'conv-1',
      clientId: 'client-1',
      quoContactId: 'contact-1',
      source: 'manual-resolve',
    });
    expect(repository.upsertClientContactLink).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: 'client-1',
        quoContactId: 'contact-1',
        source: 'manual-resolve',
      }),
    );
  });

  it('throws when attempting chat actions on unknown conversations', () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const repository = createRepository();
    repository.hasConversation.mockReturnValue(false);
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    expect(() =>
      service.listConversationMessages('missing-conv', { limit: 10 }),
    ).toThrow('missing-conv');
  });

  it('ingests quo webhook and mirrors message data', () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const repository = createRepository();
    repository.getSyncCursor.mockReturnValue(null);
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    const result = service.ingestQuoWebhook(
      {
        id: 'evt-1',
        event: 'message.received',
        data: {
          conversationId: 'conv-1',
          messageId: 'msg-1',
          content: 'Hello',
          timestamp: '2026-04-23T12:20:00.000Z',
          from: '+15145550000',
        },
      },
      undefined,
    );

    expect(repository.recordWebhookEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        providerEventId: 'evt-1',
        eventType: 'message.received',
        messageId: 'msg-1',
        conversationId: 'conv-1',
      }),
    );
    expect(repository.upsertConversations).toHaveBeenCalledWith([
      {
        id: 'conv-1',
        lastMessageAt: '2026-04-23T12:20:00.000Z',
      },
    ]);
    expect(repository.upsertMessages).toHaveBeenCalledWith('conv-1', [
      expect.objectContaining({
        id: 'msg-1',
        conversationId: 'conv-1',
        direction: 'inbound',
      }),
    ]);
    expect(result.duplicate).toBe(false);
    expect(result.mirrored).toEqual({ conversations: 1, messages: 1 });
  });

  it('returns duplicate result without re-mirroring when webhook already seen', () => {
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const repository = createRepository();
    repository.recordWebhookEvent.mockReturnValue({
      inserted: false,
      receivedAt: '2026-04-23T12:20:00.000Z',
    });
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );

    const result = service.ingestQuoWebhook(
      {
        event: 'message.delivered',
        data: {
          conversationId: 'conv-1',
          messageId: 'msg-1',
          timestamp: '2026-04-23T12:20:00.000Z',
        },
      },
      undefined,
    );

    expect(result.duplicate).toBe(true);
    expect(repository.upsertConversations).not.toHaveBeenCalled();
    expect(repository.upsertMessages).not.toHaveBeenCalled();
  });

  it('enforces signature validation when QUO_WEBHOOK_SECRET is configured', () => {
    process.env.QUO_WEBHOOK_SECRET = 'test-secret';
    const client = {
      isConfigured: jest.fn(() => true),
      listPhoneNumbers: jest.fn(),
      getFromNumber: jest.fn(() => '+14388007177'),
    };
    const repository = createRepository();
    const service = new CommunicationsChatsService(
      client as never,
      repository as never,
    );
    const payload = {
      event: 'message.received',
      data: { conversationId: 'conv-1', messageId: 'msg-1' },
    };
    const validSignature = createHmac('sha256', 'test-secret')
      .update(JSON.stringify(payload))
      .digest('hex');

    expect(() => service.ingestQuoWebhook(payload, undefined)).toThrow(
      BadRequestException,
    );
    expect(() =>
      service.ingestQuoWebhook(payload, 'invalid-signature'),
    ).toThrow(BadRequestException);
    expect(() =>
      service.ingestQuoWebhook(payload, validSignature),
    ).not.toThrow();
  });
});

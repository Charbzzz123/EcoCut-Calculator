import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  listPostgresChatConversations,
  listPostgresChatMessages,
  parseChatPage,
} from './postgres-chat-reads';

const scope = {
  companyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  issuer: 'https://issuer.example/',
  subject: 'subject-1',
};

function mockPool(respond: (sql: string, values?: unknown[]) => unknown) {
  const query = jest.fn((sql: string, values?: unknown[]) =>
    Promise.resolve(respond(sql, values)),
  );
  const release = jest.fn();
  const client = {
    query,
    release,
  } as unknown as PoolClient;
  const pool = {
    connect: jest.fn().mockResolvedValue(client),
  } as unknown as Pool;
  return { pool, query, client, release };
}

describe('parseChatPage', () => {
  it('uses the existing Chats defaults and accepts bounded search and paging', () => {
    expect(parseChatPage(undefined, undefined, '  Cedar  ')).toEqual({
      limit: 30,
      offset: 0,
      query: 'Cedar',
    });
    expect(parseChatPage('100', '5000', '')).toEqual({
      limit: 100,
      offset: 5000,
      query: '',
    });
  });

  it.each([
    ['0', undefined, undefined],
    ['101', undefined, undefined],
    ['1.5', undefined, undefined],
    [undefined, '-1', undefined],
    [undefined, '5001', undefined],
    [undefined, undefined, 42],
    [undefined, undefined, 'x'.repeat(257)],
  ])('rejects invalid page parameters %s %s %s', (limit, offset, query) => {
    expect(() => parseChatPage(limit, offset, query)).toThrow(
      BadRequestException,
    );
  });
});

describe('PostgreSQL Chats reads', () => {
  it('lists company-scoped summaries and maps Quo fields to the existing view shape', async () => {
    const { pool, query } = mockPool((sql) => {
      if (sql.includes('active_company_role')) {
        return { rows: [{ role: 'owner' }] };
      }
      if (sql.includes('SELECT c.legacy_key AS conversation_id')) {
        return {
          rows: [
            {
              conversation_id: 'conversation-1',
              linked_client_id: 'client-1',
              conversation: { displayName: 'Cedar client' },
              last_message: {
                direction: 'incoming',
                from: '+15145550123',
                content: 'Quote accepted',
              },
              last_message_at: '2026-12-01T12:00:00.000Z',
              unread_count: 2,
            },
          ],
        };
      }
      if (sql.includes('SELECT count(*)::int AS total')) {
        return { rows: [{ total: 1 }] };
      }
      return { rows: [] };
    });

    await expect(
      listPostgresChatConversations(pool, scope, {
        limit: 30,
        offset: 0,
        query: 'Cedar',
      }),
    ).resolves.toEqual({
      items: [
        {
          conversationId: 'conversation-1',
          linkedClientId: 'client-1',
          displayName: 'Cedar client',
          participantPhone: '+15145550123',
          lastMessageAt: '2026-12-01T12:00:00.000Z',
          lastMessagePreview: 'Quote accepted',
          lastMessageDirection: 'inbound',
          unreadCount: 2,
        },
      ],
      total: 1,
      limit: 30,
      offset: 0,
    });

    const conversationQuery = query.mock.calls.find(([sql]) =>
      sql.includes('SELECT c.legacy_key AS conversation_id'),
    );
    expect(conversationQuery?.[1]).toEqual([scope.companyId, 'cedar', 30, 0]);
    expect(conversationQuery?.[0]).toContain('c.company_id = $1');
    expect(query.mock.calls.map(([sql]) => sql)).toContain(
      'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
    );
    expect(query.mock.calls.map(([sql]) => sql)).toContain(
      'SET LOCAL ROLE ecogrand_runtime',
    );
  });

  it('reads only messages attached to an existing conversation in the selected company', async () => {
    const { pool, query } = mockPool((sql) => {
      if (sql.includes('active_company_role')) {
        return { rows: [{ role: 'owner' }] };
      }
      if (
        sql.includes('SELECT 1 FROM crm_communications.current_chat_records')
      ) {
        return { rowCount: 1, rows: [{ '?column?': 1 }] };
      }
      if (sql.includes('SELECT legacy_key AS message_id')) {
        return {
          rows: [
            {
              message_id: 'message-1',
              conversation_id: 'conversation-1',
              payload: { direction: 'outgoing', text: 'Thanks' },
              created_at: '2026-12-01T13:00:00.000Z',
            },
          ],
        };
      }
      if (sql.includes('count(*)::int AS total')) {
        return { rows: [{ total: 1 }] };
      }
      return { rows: [] };
    });

    await expect(
      listPostgresChatMessages(pool, scope, 'conversation-1', {
        limit: 50,
        offset: 0,
      }),
    ).resolves.toEqual({
      conversationId: 'conversation-1',
      items: [
        {
          messageId: 'message-1',
          conversationId: 'conversation-1',
          direction: 'outbound',
          content: 'Thanks',
          from: null,
          to: null,
          createdAt: '2026-12-01T13:00:00.000Z',
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
    });

    expect(
      query.mock.calls.some(
        ([sql, values]) =>
          sql.includes("kind = 'message'") && values?.includes(scope.companyId),
      ),
    ).toBe(true);
  });

  it('does not return messages for a conversation outside the selected company', async () => {
    const { pool, query, release } = mockPool((sql) => {
      if (sql.includes('active_company_role')) {
        return { rows: [{ role: 'owner' }] };
      }
      if (
        sql.includes('SELECT 1 FROM crm_communications.current_chat_records')
      ) {
        return { rowCount: 0, rows: [] };
      }
      return { rows: [] };
    });

    await expect(
      listPostgresChatMessages(pool, scope, 'other-company-conversation', {
        limit: 30,
        offset: 0,
      }),
    ).rejects.toThrow(NotFoundException);
    expect(
      query.mock.calls.some(([sql]) =>
        sql.includes('SELECT legacy_key AS message_id'),
      ),
    ).toBe(false);
    expect(release).toHaveBeenCalled();
  });
});

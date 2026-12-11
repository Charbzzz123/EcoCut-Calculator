import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';

export interface ChatPage {
  limit: number;
  offset: number;
  query?: string;
}

interface ConversationRow {
  conversation_id: string;
  linked_client_id: string | null;
  conversation: Record<string, unknown>;
  last_message: Record<string, unknown> | null;
  last_message_at: string | null;
  unread_count: number;
}

interface MessageRow {
  message_id: string;
  conversation_id: string;
  payload: Record<string, unknown>;
  created_at: string | null;
}

const asText = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;
const asTextArrayFirst = (value: unknown): string | null =>
  Array.isArray(value) ? asText(value[0]) : null;

function direction(value: unknown): 'inbound' | 'outbound' | 'unknown' {
  const normalized = asText(value)?.toLowerCase();
  if (normalized === 'inbound' || normalized === 'incoming') return 'inbound';
  if (normalized === 'outbound' || normalized === 'outgoing') return 'outbound';
  return 'unknown';
}

function phone(value: unknown): string | null {
  const raw = asText(value);
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7) return null;
  if (raw.startsWith('+')) return `+${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return digits.length === 10 ? `+1${digits}` : `+${digits}`;
}

function toConversation(row: ConversationRow) {
  const msg = row.last_message ?? {};
  const dir = direction(msg.direction);
  const participantPhone =
    (dir === 'inbound' ? phone(msg.from) : null) ??
    (dir === 'outbound'
      ? phone(asText(msg.to) ?? asTextArrayFirst(msg.to))
      : null) ??
    phone(row.conversation.phoneNumber) ??
    phone(row.conversation.phone) ??
    phone(row.conversation.participantPhone) ??
    phone(asTextArrayFirst(row.conversation.participants)) ??
    phone(row.conversation.number);
  return {
    conversationId: row.conversation_id,
    linkedClientId: row.linked_client_id,
    displayName:
      asText(row.conversation.displayName) ??
      asText(row.conversation.name) ??
      asText(row.conversation.contactName) ??
      participantPhone,
    participantPhone,
    lastMessageAt: row.last_message_at,
    lastMessagePreview:
      asText(msg.content) ?? asText(msg.text) ?? asText(msg.body),
    lastMessageDirection: dir,
    unreadCount: Math.max(0, Number(row.unread_count) || 0),
  };
}

export function parseChatPage(
  rawLimit: unknown,
  rawOffset: unknown,
  rawQuery?: unknown,
): ChatPage {
  const limit =
    rawLimit === undefined
      ? 30
      : typeof rawLimit === 'string' && /^[0-9]+$/.test(rawLimit)
        ? Number(rawLimit)
        : NaN;
  const offset =
    rawOffset === undefined
      ? 0
      : typeof rawOffset === 'string' && /^[0-9]+$/.test(rawOffset)
        ? Number(rawOffset)
        : NaN;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new BadRequestException('Limit must be an integer from 1 to 100.');
  }
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 5000) {
    throw new BadRequestException('Offset must be an integer from 0 to 5000.');
  }
  if (rawQuery !== undefined && typeof rawQuery !== 'string') {
    throw new BadRequestException('Query must be text.');
  }
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (query.length > 256) {
    throw new BadRequestException('Query must be 256 characters or fewer.');
  }
  return { limit, offset, query };
}

const inboundTimestamp = `COALESCE(
  inbound.payload #>> '{payload,createdAt}',
  inbound.payload #>> '{payload,created_at}',
  inbound.payload->>'created_at'
)`;

const conversationProjection = `
  SELECT c.legacy_key AS conversation_id,
         link.client_id AS linked_client_id,
         c.payload->'payload' AS conversation,
         latest.payload->'payload' AS last_message,
         COALESCE(
           c.payload #>> '{payload,lastMessageAt}',
           c.payload #>> '{payload,last_message_at}',
           latest.payload #>> '{payload,createdAt}',
           latest.payload #>> '{payload,created_at}'
         ) AS last_message_at,
         (
           SELECT count(*)::int
           FROM crm_communications.records AS inbound
           WHERE inbound.company_id = c.company_id
             AND inbound.kind = 'message'
             AND inbound.payload->>'conversation_id' = c.legacy_key
             AND lower(COALESCE(inbound.payload #>> '{payload,direction}', '')) IN ('inbound', 'incoming')
             AND COALESCE(${inboundTimestamp}, '') > COALESCE(read_marker.payload->>'last_read_at', '')
             AND CASE
               WHEN runtime_marker.last_read_at IS NOT NULL
                AND pg_input_is_valid(${inboundTimestamp}, 'timestamp with time zone')
               THEN (${inboundTimestamp})::timestamptz > runtime_marker.last_read_at
               ELSE true
             END
         ) AS unread_count
`;

const conversationJoins = `
  FROM crm_communications.records AS c
  LEFT JOIN LATERAL (
    SELECT candidate.client_id
    FROM (
      SELECT client.id AS client_id, 0 AS priority,
             COALESCE(link_record.payload->>'updated_at', '') AS updated_at
      FROM crm_communications.records AS link_record
      JOIN crm_entries.clients AS client
        ON client.company_id = link_record.company_id
       AND client.legacy_key = link_record.client_key
      WHERE link_record.company_id = c.company_id
        AND link_record.kind = 'client_link'
        AND link_record.payload->>'quo_contact_id' = c.payload #>> '{payload,contactId}'
      UNION ALL
      SELECT runtime_link.client_id, 1, ''
      FROM crm_communications.chat_client_links AS runtime_link
      WHERE runtime_link.company_id = c.company_id
        AND runtime_link.contact_id = c.payload #>> '{payload,contactId}'
    ) AS candidate
    ORDER BY candidate.priority, candidate.updated_at DESC, candidate.client_id
    LIMIT 1
  ) AS link ON true
  LEFT JOIN LATERAL (
    SELECT m.payload, m.legacy_key
    FROM crm_communications.records AS m
    WHERE m.company_id = c.company_id
      AND m.kind = 'message'
      AND m.payload->>'conversation_id' = c.legacy_key
    ORDER BY COALESCE(
               m.payload #>> '{payload,createdAt}',
               m.payload #>> '{payload,created_at}',
               m.payload->>'created_at',
               ''
             ) DESC, m.legacy_key DESC
    LIMIT 1
  ) AS latest ON true`;

const readStateJoins = `
  LEFT JOIN crm_communications.records AS read_marker
    ON read_marker.company_id = c.company_id
   AND read_marker.kind = 'read_marker'
   AND read_marker.legacy_key = c.legacy_key
  LEFT JOIN crm_communications.chat_read_markers AS runtime_marker
    ON runtime_marker.company_id = c.company_id
   AND runtime_marker.conversation_id = c.legacy_key
`;

async function readConversationPage(
  pool: Pool,
  scope: CompanyScope,
  page: ChatPage,
  selection: 'all' | 'unlinked',
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) => {
    const search = (page.query?.trim() ?? '').toLowerCase();
    const where = `
      WHERE c.company_id = $1 AND c.kind = 'conversation'
        AND ($2 = '' OR strpos(lower(c.payload::text), $2) > 0
          OR strpos(lower(COALESCE(latest.payload::text, '')), $2) > 0
          OR strpos(lower(COALESCE(link.client_id, '')), $2) > 0)
        ${selection === 'unlinked' ? 'AND link.client_id IS NULL' : ''}`;
    const [items, total] = await Promise.all([
      client.query<ConversationRow>(
        `${conversationProjection}
         ${conversationJoins}
         ${readStateJoins}
         ${where}
         ORDER BY COALESCE(
                    c.payload #>> '{payload,lastMessageAt}',
                    c.payload #>> '{payload,last_message_at}',
                    latest.payload #>> '{payload,createdAt}',
                    latest.payload #>> '{payload,created_at}',
                    c.payload #>> '{payload,updatedAt}',
                    c.payload #>> '{payload,updated_at}'
                  ) DESC ${selection === 'unlinked' ? 'NULLS LAST' : ''},
                  c.legacy_key DESC
         LIMIT $3 OFFSET $4`,
        [scope.companyId, search, page.limit, page.offset],
      ),
      client.query<{ total: number }>(
        `SELECT count(*)::int AS total ${conversationJoins} ${where}`,
        [scope.companyId, search],
      ),
    ]);
    return {
      rows: items.rows,
      total: total.rows[0]?.total ?? 0,
      limit: page.limit,
      offset: page.offset,
    };
  });
}

export async function listPostgresChatConversations(
  pool: Pool,
  scope: CompanyScope,
  page: ChatPage,
) {
  const { rows, ...paging } = await readConversationPage(
    pool,
    scope,
    page,
    'all',
  );
  return { items: rows.map(toConversation), ...paging };
}

export async function listPostgresUnlinkedChats(
  pool: Pool,
  scope: CompanyScope,
  page: ChatPage,
) {
  const { rows, ...paging } = await readConversationPage(
    pool,
    scope,
    page,
    'unlinked',
  );
  return {
    items: rows.map((row) => {
      const summary = toConversation(row);
      return {
        conversationId: summary.conversationId,
        quoContactId: asText(row.conversation.contactId),
        displayName: summary.displayName,
        participantPhone: summary.participantPhone,
        lastMessageAt: summary.lastMessageAt,
        unreadCount: summary.unreadCount,
      };
    }),
    ...paging,
  };
}

export async function listPostgresChatMessages(
  pool: Pool,
  scope: CompanyScope,
  conversationId: string,
  page: ChatPage,
) {
  if (!conversationId.trim() || conversationId.length > 256) {
    throw new BadRequestException(
      'Conversation id must be 1 to 256 characters.',
    );
  }
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) => {
    const exists = await client.query(
      `SELECT 1 FROM crm_communications.records
       WHERE company_id = $1 AND kind = 'conversation' AND legacy_key = $2`,
      [scope.companyId, conversationId],
    );
    if (!exists.rowCount)
      throw new NotFoundException('Conversation not found.');
    const [messages, total] = await Promise.all([
      client.query<MessageRow>(
        `SELECT legacy_key AS message_id,
                payload->>'conversation_id' AS conversation_id,
                payload->'payload' AS payload,
                COALESCE(
                  payload #>> '{payload,createdAt}',
                  payload #>> '{payload,created_at}',
                  payload->>'created_at'
                ) AS created_at
         FROM crm_communications.records
         WHERE company_id = $1 AND kind = 'message'
           AND payload->>'conversation_id' = $2
         ORDER BY COALESCE(payload->>'created_at', '') DESC, legacy_key DESC
         LIMIT $3 OFFSET $4`,
        [scope.companyId, conversationId, page.limit, page.offset],
      ),
      client.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM crm_communications.records
         WHERE company_id = $1 AND kind = 'message' AND payload->>'conversation_id' = $2`,
        [scope.companyId, conversationId],
      ),
    ]);
    return {
      conversationId,
      items: messages.rows.map((row) => ({
        messageId: row.message_id,
        conversationId: row.conversation_id,
        direction: direction(row.payload.direction),
        content:
          asText(row.payload.content) ??
          asText(row.payload.text) ??
          asText(row.payload.body),
        from: asText(row.payload.from),
        to: asText(row.payload.to) ?? asTextArrayFirst(row.payload.to),
        createdAt:
          row.created_at ??
          asText(row.payload.createdAt) ??
          asText(row.payload.updatedAt),
      })),
      total: total.rows[0]?.total ?? 0,
      limit: page.limit,
      offset: page.offset,
    };
  });
}

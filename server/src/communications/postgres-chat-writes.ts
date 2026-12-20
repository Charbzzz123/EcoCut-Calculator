import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';

type Kind =
  | 'conversation'
  | 'message'
  | 'cursor'
  | 'webhook_event'
  | 'monthly_usage';
type RecordValue = Record<string, unknown>;
const identifier = (v: unknown): string => {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9:_-]{1,256}$/.test(v)) {
    throw new BadRequestException('Invalid chat identifier.');
  }
  return v;
};
const timestamp = (v: unknown): string => {
  if (
    typeof v !== 'string' ||
    !Number.isFinite(Date.parse(v)) ||
    !/^\d{4}-\d\d-\d\dT/.test(v)
  ) {
    throw new BadRequestException('Invalid chat timestamp.');
  }
  return new Date(v).toISOString();
};
function object(v: unknown): RecordValue {
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new BadRequestException('Invalid chat payload.');
  return v as RecordValue;
}
async function read(db: PoolClient, company: string, kind: Kind, key: string) {
  return (
    await db.query<{ payload: RecordValue }>(
      'SELECT payload FROM crm_communications.current_chat_records WHERE company_id=$1 AND kind=$2 AND legacy_key=$3',
      [company, kind, key],
    )
  ).rows[0]?.payload;
}
async function put(
  db: PoolClient,
  company: string,
  kind: Kind,
  key: string,
  payload: RecordValue,
) {
  await db.query(
    `INSERT INTO crm_communications.runtime_chat_records(company_id,kind,legacy_key,payload)
     VALUES ($1,$2,$3,$4) ON CONFLICT(company_id,kind,legacy_key)
     DO UPDATE SET payload=EXCLUDED.payload`,
    [company, kind, key, payload],
  );
}
async function advance(
  db: PoolClient,
  company: string,
  key: string,
  at: string,
) {
  const previous = await read(db, company, 'cursor', key);
  const value = previous?.cursor_value;
  if (
    typeof value === 'string' &&
    Number.isFinite(Date.parse(value)) &&
    Date.parse(value) >= Date.parse(at)
  )
    return;
  await put(db, company, 'cursor', key, {
    cursor_key: key,
    cursor_value: at,
    updated_at: new Date().toISOString(),
  });
}

export function reserveChatRequest(
  pool: Pool,
  scope: CompanyScope,
  month: string,
  limit: number,
) {
  if (
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
    !Number.isSafeInteger(limit) ||
    limit < 1
  ) {
    throw new BadRequestException('Invalid usage period or limit.');
  }
  return withOwnerCompanyTransaction(pool, scope, 'write', async (db) => {
    const previous = await read(db, scope.companyId, 'monthly_usage', month);
    const count = Number(previous?.requests ?? 0);
    if (!Number.isSafeInteger(count) || count < 0)
      throw new ConflictException('Invalid imported usage.');
    if (count >= limit) return { allowed: false, requests: count };
    await put(db, scope.companyId, 'monthly_usage', month, {
      ...previous,
      month,
      requests: count + 1,
    });
    return { allowed: true, requests: count + 1 };
  });
}

export function applyChatEvent(
  pool: Pool,
  scope: CompanyScope,
  input: unknown,
  signature: string | undefined,
  secret: string,
) {
  if (!secret) throw new ForbiddenException('Webhook signing is unconfigured.');
  const expected = createHmac('sha256', secret)
    .update(JSON.stringify(input))
    .digest();
  const received =
    signature && /^[a-fA-F0-9]{64}$/.test(signature)
      ? Buffer.from(signature, 'hex')
      : Buffer.alloc(0);
  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  ) {
    throw new ForbiddenException('Invalid webhook signature.');
  }
  const event = object(input);
  const eventId = identifier(event.id);
  const data = object(event.data);
  const conversation = identifier(data.conversationId);
  const message = identifier(data.messageId);
  const at = timestamp(data.timestamp);
  if (
    typeof data.content !== 'string' ||
    data.content.length > 10000 ||
    (event.type !== 'message.received' && event.type !== 'message.delivered')
  ) {
    throw new BadRequestException('Invalid chat event.');
  }
  return withOwnerCompanyTransaction(pool, scope, 'write', async (db) => {
    const existing = await read(db, scope.companyId, 'webhook_event', eventId);
    if (existing) return { duplicate: true };
    await mirrorChat(
      db,
      scope.companyId,
      conversation,
      message,
      at,
      data.content as string,
      event.type === 'message.received' ? 'inbound' : 'outbound',
    );
    await put(db, scope.companyId, 'webhook_event', eventId, {
      provider: 'quo',
      occurred_at: at,
    });
    await advance(db, scope.companyId, 'conversations', at);
    await advance(db, scope.companyId, 'messages', at);
    return { duplicate: false };
  });
}

export function advanceChatCheckpoint(
  pool: Pool,
  scope: CompanyScope,
  key: string,
  value: string,
) {
  if (!['conversations', 'messages', 'last_sync_at'].includes(key))
    throw new BadRequestException('Invalid checkpoint.');
  const at = timestamp(value);
  return withOwnerCompanyTransaction(pool, scope, 'write', (db) =>
    advance(db, scope.companyId, key, at),
  );
}

async function mirrorChat(
  db: PoolClient,
  company: string,
  conversation: string,
  message: string,
  at: string,
  content: string,
  direction: 'inbound' | 'outbound',
) {
  const previous = await read(db, company, 'conversation', conversation);
  const oldPayload = previous?.payload as RecordValue | undefined;
  const oldTime = oldPayload?.lastMessageAt;
  const last =
    typeof oldTime === 'string' && Date.parse(oldTime) > Date.parse(at)
      ? oldTime
      : at;
  await put(db, company, 'conversation', conversation, {
    ...previous,
    payload: { ...oldPayload, id: conversation, lastMessageAt: last },
  });
  const previousMessage = await read(db, company, 'message', message);
  if (previousMessage && previousMessage.conversation_id !== conversation) {
    throw new ConflictException('Message belongs to another conversation.');
  }
  const prior = previousMessage?.payload as RecordValue | undefined;
  if (
    typeof prior?.createdAt === 'string' &&
    Date.parse(prior.createdAt) > Date.parse(at)
  )
    return;
  await put(db, company, 'message', message, {
    ...previousMessage,
    conversation_id: conversation,
    payload: {
      ...prior,
      id: message,
      conversationId: conversation,
      content,
      createdAt: at,
      direction: direction === 'inbound' ? 'inbound' : 'outbound',
    },
  });
}

// The caller supplies a bounded page from its company-specific provider adapter.
// The rehearsal uses a local fixture adapter and never contacts a provider.
export function syncChatPage(pool: Pool, scope: CompanyScope, input: unknown) {
  if (!Array.isArray(input) || input.length > 100)
    throw new BadRequestException('Invalid sync page.');
  const messages = input.map((item) => {
    const row = object(item);
    if (
      typeof row.content !== 'string' ||
      row.content.length > 10000 ||
      (row.direction !== 'inbound' && row.direction !== 'outbound')
    )
      throw new BadRequestException('Invalid sync message.');
    const direction: 'inbound' | 'outbound' = row.direction;
    return {
      conversation: identifier(row.conversationId),
      message: identifier(row.messageId),
      at: timestamp(row.timestamp),
      content: row.content,
      direction,
    };
  });
  return withOwnerCompanyTransaction(pool, scope, 'write', async (db) => {
    for (const row of messages) {
      await mirrorChat(
        db,
        scope.companyId,
        row.conversation,
        row.message,
        row.at,
        row.content,
        row.direction,
      );
      await advance(db, scope.companyId, 'messages', row.at);
      await advance(db, scope.companyId, 'conversations', row.at);
    }
    return { processed: messages.length };
  });
}

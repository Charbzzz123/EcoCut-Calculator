import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';

export function parseChatIdentifier(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 256 ||
    /[\p{Cc}\p{Surrogate}]/u.test(value)
  ) {
    throw new BadRequestException('Provide a valid chat identifier.');
  }
  return value;
}

export function parseReadThroughMessage(body: unknown): string {
  if (
    !body ||
    typeof body !== 'object' ||
    !('messageId' in body) ||
    Object.keys(body).length !== 1
  ) {
    throw new BadRequestException('Provide only the viewed message ID.');
  }
  return parseChatIdentifier(body.messageId);
}

export function markPostgresChatRead(
  pool: Pool,
  scope: CompanyScope,
  conversationId: string,
  messageId: string,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const { rows } = await client.query<{ created_at: string | null }>(
      `SELECT COALESCE(message.payload #>> '{payload,createdAt}',
                       message.payload #>> '{payload,created_at}',
                       message.payload->>'created_at') AS created_at
       FROM crm_communications.current_chat_records AS conversation
       JOIN crm_communications.current_chat_records AS message
         ON message.company_id = conversation.company_id
        AND message.kind = 'message'
        AND message.payload->>'conversation_id' = conversation.legacy_key
       WHERE conversation.company_id = $1 AND conversation.kind = 'conversation'
         AND conversation.legacy_key = $2 AND message.legacy_key = $3`,
      [scope.companyId, conversationId, messageId],
    );
    if (!rows[0]) throw new NotFoundException('Message not found.');

    const timestamp = rows[0].created_at;
    if (
      !timestamp ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(
        timestamp,
      )
    ) {
      throw new ConflictException('The message has no usable timestamp.');
    }

    const result = await client.query(
      `INSERT INTO crm_communications.chat_read_markers AS marker
         (company_id, conversation_id, last_read_at)
       SELECT $1, $2, CASE WHEN pg_input_is_valid($3, 'timestamp with time zone')
                           THEN $3::timestamptz END
       WHERE pg_input_is_valid($3, 'timestamp with time zone')
       ON CONFLICT (company_id, conversation_id) DO UPDATE
       SET last_read_at = GREATEST(marker.last_read_at, EXCLUDED.last_read_at)`,
      [scope.companyId, conversationId, timestamp],
    );
    if (!result.rowCount) {
      throw new ConflictException('The message has no usable timestamp.');
    }
  });
}

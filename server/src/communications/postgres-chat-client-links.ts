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

export function parseChatClientLink(body: unknown): string {
  if (
    !body ||
    typeof body !== 'object' ||
    !Object.hasOwn(body, 'clientId') ||
    !('clientId' in body) ||
    Object.keys(body).length !== 1 ||
    typeof body.clientId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(body.clientId)
  ) {
    throw new BadRequestException('Provide only a valid client ID.');
  }
  return body.clientId;
}

export function linkPostgresChatClient(
  pool: Pool,
  scope: CompanyScope,
  conversationId: string,
  clientId: string,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (db) => {
    const conversation = await db.query<{ contact_id: string | null }>(
      `SELECT payload #>> '{payload,contactId}' AS contact_id
       FROM crm_communications.records
       WHERE company_id = $1 AND kind = 'conversation' AND legacy_key = $2`,
      [scope.companyId, conversationId],
    );
    if (!conversation.rows[0]) {
      throw new NotFoundException('Conversation not found.');
    }
    const contactId = conversation.rows[0].contact_id;
    if (
      !contactId?.trim() ||
      contactId.length > 256 ||
      /[\p{Cc}\p{Surrogate}]/u.test(contactId)
    ) {
      throw new ConflictException(
        'The conversation has no usable mirrored contact.',
      );
    }

    const client = await db.query(
      'SELECT 1 FROM crm_entries.clients WHERE company_id = $1 AND id = $2',
      [scope.companyId, clientId],
    );
    if (!client.rowCount) throw new NotFoundException('Client not found.');

    const existing = await db.query<{
      client_id: string;
      contact_id: string | null;
    }>(
      `SELECT client_id, contact_id
       FROM crm_communications.chat_client_links
       WHERE company_id = $1 AND (contact_id = $2 OR client_id = $3)
       UNION ALL
       SELECT client.id, link.payload->>'quo_contact_id'
       FROM crm_communications.records AS link
       JOIN crm_entries.clients AS client
         ON client.company_id = link.company_id AND client.legacy_key = link.client_key
       WHERE link.company_id = $1 AND link.kind = 'client_link'
         AND (link.payload->>'quo_contact_id' = $2 OR client.id = $3)`,
      [scope.companyId, contactId, clientId],
    );
    if (
      existing.rows.some(
        (row) => row.client_id !== clientId || row.contact_id !== contactId,
      )
    ) {
      throw new ConflictException(
        'The contact or client already has a different link.',
      );
    }
    if (existing.rows.length) return;

    const result = await db.query(
      `INSERT INTO crm_communications.chat_client_links (company_id, contact_id, client_id)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [scope.companyId, contactId, clientId],
    );
    if (!result.rowCount) {
      throw new ConflictException(
        'The contact or client already has a different link.',
      );
    }
  });
}

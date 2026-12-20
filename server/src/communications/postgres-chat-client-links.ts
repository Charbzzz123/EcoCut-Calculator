import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  PreconditionFailedException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';

export const chatClientLinkJoin = `
  LEFT JOIN LATERAL (
    SELECT candidate.client_id, candidate.revision
    FROM (
      SELECT client.id AS client_id, 0 AS priority, NULL::uuid AS revision,
             COALESCE(link_record.payload->>'updated_at', '') AS updated_at
      FROM crm_communications.current_chat_records AS link_record
      JOIN crm_entries.clients AS client
        ON client.company_id = link_record.company_id
       AND client.legacy_key = link_record.client_key
      WHERE link_record.company_id = c.company_id
        AND link_record.kind = 'client_link'
        AND link_record.payload->>'quo_contact_id' = c.payload #>> '{payload,contactId}'
      UNION ALL
      SELECT runtime_link.client_id, 1, runtime_link.revision, ''
      FROM crm_communications.chat_client_links AS runtime_link
      WHERE runtime_link.company_id = c.company_id
        AND runtime_link.contact_id = c.payload #>> '{payload,contactId}'
    ) AS candidate
    ORDER BY candidate.priority, candidate.updated_at DESC, candidate.client_id
    LIMIT 1
  ) AS link ON true`;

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
       FROM crm_communications.current_chat_records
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
       FROM crm_communications.current_chat_records AS link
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

export function parseChatLinkRevision(header: string | undefined): string {
  const match =
    /^"([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})"$/.exec(
      header ?? '',
    );
  if (!match)
    throw new BadRequestException(
      'Provide the quoted link revision in If-Match.',
    );
  return match[1];
}

async function readChatLink(
  db: PoolClient,
  companyId: string,
  conversationId: string,
) {
  const { rows } = await db.query<{
    contact_id: string | null;
    client_id: string | null;
    revision: string | null;
  }>(
    `SELECT c.payload #>> '{payload,contactId}' AS contact_id, link.client_id, link.revision
     FROM crm_communications.current_chat_records AS c
     ${chatClientLinkJoin}
     WHERE c.company_id = $1 AND c.kind = 'conversation' AND c.legacy_key = $2`,
    [companyId, conversationId],
  );
  if (!rows[0]) throw new NotFoundException('Conversation not found.');
  return rows[0];
}

export function readPostgresChatClientLink(
  pool: Pool,
  scope: CompanyScope,
  conversationId: string,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (db) => {
    const link = await readChatLink(db, scope.companyId, conversationId);
    return {
      clientId: link.client_id,
      source: link.revision ? 'runtime' : link.client_id ? 'imported' : null,
      revision: link.revision,
    };
  });
}

export function unlinkPostgresChatClient(
  pool: Pool,
  scope: CompanyScope,
  conversationId: string,
  expectedRevision: string,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (db) => {
    const link = await readChatLink(db, scope.companyId, conversationId);
    if (!link.client_id) return;
    if (!link.revision) {
      throw new ConflictException(
        'Imported chat links cannot be removed in this rehearsal.',
      );
    }
    if (link.revision !== expectedRevision) {
      throw new PreconditionFailedException('The chat link has changed.');
    }
    const result = await db.query(
      `DELETE FROM crm_communications.chat_client_links
       WHERE company_id = $1 AND contact_id = $2 AND revision = $3`,
      [scope.companyId, link.contact_id, expectedRevision],
    );
    if (!result.rowCount)
      throw new PreconditionFailedException('The chat link has changed.');
  });
}

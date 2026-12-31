import { ConflictException, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import type { EntryFormDto } from './dto/create-entry.dto';
import { clientContactMatch } from './dto/parse-client-contact';
import type { OpportunityCreation } from './dto/parse-opportunity-creation';
import { buildNewEntry, legacyClientKey } from './entry-creation';
import type { StoredEntry } from './entries.types';
import { findUnambiguousClientCandidate } from './postgres-clients';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function resolveClient(
  db: PoolClient,
  companyId: string,
  form: EntryFormDto,
  selectedId?: string,
): Promise<string> {
  if (selectedId) {
    const selected = await db.query(
      'SELECT id FROM crm_entries.clients WHERE company_id = $1 AND id = $2',
      [companyId, selectedId],
    );
    if (!selected.rowCount) throw new NotFoundException('Client not found.');
    return selectedId;
  }

  await findUnambiguousClientCandidate(db, companyId, clientContactMatch(form));
  const legacyKey = legacyClientKey(form);
  const existing = await db.query<{
    id: string;
    contact: Pick<EntryFormDto, 'firstName' | 'lastName'>;
  }>(
    `SELECT id, contact FROM crm_entries.clients
     WHERE company_id = $1 AND COALESCE(contact_match_override, legacy_key) = $2`,
    [companyId, legacyKey],
  );
  const match = existing.rows[0];
  if (match) {
    for (const field of ['firstName', 'lastName'] as const) {
      const name = match.contact[field].trim().toLowerCase();
      if (name && name !== form[field].trim().toLowerCase()) {
        throw new ConflictException(
          'This contact matches an existing client with a different name. Select the client explicitly.',
        );
      }
    }
    return match.id;
  }

  // Legacy links retain the original key even after the current contact changes.
  const historical = await db.query(
    'SELECT 1 FROM crm_entries.clients WHERE company_id = $1 AND legacy_key = $2',
    [companyId, legacyKey],
  );
  const id = historical.rowCount
    ? randomBytes(32).toString('hex')
    : sha256(legacyKey);
  const importKey = historical.rowCount ? `local:${id}` : legacyKey;
  const { firstName, lastName, address, phone, email = '' } = form;
  try {
    await db.query(
      `INSERT INTO crm_entries.clients (company_id, id, legacy_key, contact, contact_match_override)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        companyId,
        id,
        importKey,
        { firstName, lastName, address, phone, email },
        historical.rowCount ? legacyKey : null,
      ],
    );
  } catch (error: unknown) {
    if (
      error &&
      typeof error === 'object' &&
      'constraint' in error &&
      error.constraint === 'clients_company_id_fkey'
    ) {
      throw new ConflictException(
        'Set up the entries store for this company first.',
      );
    }
    throw error;
  }
  return id;
}

export function createPostgresOpportunity(
  pool: Pool,
  scope: CompanyScope,
  requestId: string,
  input: OpportunityCreation,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', (db) =>
    createOpportunityInTransaction(db, scope.companyId, requestId, input),
  );
}

export async function createOpportunityInTransaction(
  db: PoolClient,
  companyId: string,
  requestId: string,
  input: OpportunityCreation,
) {
  const requestHash = sha256(JSON.stringify(input));
  const existing = await db.query<{
    client_id: string;
    creation_response: StoredEntry;
    creation_request_sha256: string;
  }>(
    `SELECT client_id, creation_response, creation_request_sha256
       FROM crm_entries.opportunities WHERE company_id = $1 AND creation_request_id = $2`,
    [companyId, requestId],
  );
  const replay = existing.rows[0];
  if (replay) {
    if (replay.creation_request_sha256 !== requestHash) {
      throw new ConflictException(
        'This idempotency key was used for a different request.',
      );
    }
    return { ...replay.creation_response, clientId: replay.client_id };
  }

  const entry = buildNewEntry(input.entry);
  const clientId = await resolveClient(
    db,
    companyId,
    entry.form,
    input.clientId,
  );
  await db.query(
    `INSERT INTO crm_entries.opportunities (
         company_id, id, client_id, sales_status, created_at, status_changed_at, accepted_at,
         legacy_entry, creation_response, creation_request_id, creation_request_sha256
       ) VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $7, $8, $9)`,
    [
      companyId,
      entry.id,
      clientId,
      entry.salesStatus,
      entry.createdAt,
      entry.acceptedAt,
      entry,
      requestId,
      requestHash,
    ],
  );
  if (entry.salesStatus === 'accepted') {
    await db.query(
      'INSERT INTO crm_entries.jobs (company_id, opportunity_id) VALUES ($1, $2)',
      [companyId, entry.id],
    );
  }
  return { ...entry, clientId };
}

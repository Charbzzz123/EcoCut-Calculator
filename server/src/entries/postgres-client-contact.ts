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
import type { ClientContact } from './dto/parse-client-contact';
import { legacyClientKey } from './entry-creation';

export function updatePostgresClientContact(
  pool: Pool,
  scope: CompanyScope,
  clientId: string,
  patch: Partial<ClientContact>,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (db) => {
    const { rows } = await db.query<{
      contact: ClientContact;
      legacy_key: string;
    }>(
      'SELECT contact, legacy_key FROM crm_entries.clients WHERE company_id = $1 AND id = $2 FOR UPDATE',
      [scope.companyId, clientId],
    );
    const current = rows[0];
    if (!current) throw new NotFoundException('Client not found.');

    const contact = { ...current.contact, ...patch };
    const { firstName, lastName, email, phone, address } = contact;
    if (!email?.trim() && !phone?.trim() && !address?.trim()) {
      throw new BadRequestException(
        'Keep at least one email, phone or address.',
      );
    }

    const contactKey = legacyClientKey(contact);
    try {
      await db.query(
        'UPDATE crm_entries.clients SET contact = $3, contact_match_override = $4 WHERE company_id = $1 AND id = $2',
        [
          scope.companyId,
          clientId,
          contact,
          contactKey === current.legacy_key ? null : contactKey,
        ],
      );
    } catch (error: unknown) {
      if (
        error &&
        typeof error === 'object' &&
        'constraint' in error &&
        error.constraint === 'clients_current_contact_key'
      ) {
        throw new ConflictException(
          'This contact matches another client in this company.',
        );
      }
      throw error;
    }

    return {
      clientId,
      firstName,
      lastName,
      address,
      phone,
      email: email || undefined,
    };
  });
}

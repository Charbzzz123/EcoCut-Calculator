import { ConflictException } from '@nestjs/common';
import type { Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import { findPostgresEntry, toEntry } from './postgres-entries';

export function acceptPostgresOpportunity(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
) {
  const { companyId } = scope;
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const entry = await findPostgresEntry(client, companyId, entryId);
    if (entry.sales_status === 'accepted') return toEntry(entry);
    if (
      entry.sales_status !== 'open' ||
      entry.execution?.status === 'running' ||
      entry.execution?.status === 'completed'
    ) {
      throw new ConflictException('This opportunity cannot be accepted.');
    }

    const updated = await client.query(
      `UPDATE crm_entries.opportunities
       SET sales_status = 'accepted',
           status_changed_at = statement_timestamp(),
           accepted_at = statement_timestamp()
       WHERE company_id = $1 AND id = $2 AND sales_status = 'open'`,
      [companyId, entryId],
    );
    if (updated.rowCount !== 1) {
      throw new ConflictException(
        'This opportunity changed. Refresh and retry.',
      );
    }

    await client.query(
      `INSERT INTO crm_entries.jobs (company_id, opportunity_id)
       VALUES ($1, $2) ON CONFLICT (company_id, opportunity_id) DO NOTHING`,
      [companyId, entryId],
    );
    return toEntry(await findPostgresEntry(client, companyId, entryId));
  });
}

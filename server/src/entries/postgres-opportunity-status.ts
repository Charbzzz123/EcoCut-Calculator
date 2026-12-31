import { ConflictException } from '@nestjs/common';
import type { Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import type { SalesStatus } from './dto/create-entry.dto';
import { requireNoCrewWork } from './postgres-job-booking-guards';
import { findPostgresEntry, toEntry } from './postgres-entries';

export function changePostgresOpportunityStatus(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
  target: SalesStatus,
  expected?: SalesStatus,
) {
  const { companyId } = scope;
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const entry = await findPostgresEntry(client, companyId, entryId);
    if (entry.sales_status === target) return toEntry(entry);
    if (expected && entry.sales_status !== expected) {
      throw new ConflictException(
        'This opportunity changed. Refresh and retry.',
      );
    }
    if (
      (target === 'accepted' && entry.sales_status !== 'open') ||
      entry.execution?.status === 'running' ||
      entry.execution?.status === 'completed'
    ) {
      throw new ConflictException(
        'This opportunity cannot change to the requested sales status.',
      );
    }

    if (target !== 'accepted') {
      if (entry.calendar) {
        throw new ConflictException(
          'Remove the calendar booking before changing the sales status.',
        );
      }
      await requireNoCrewWork(client, companyId, entryId);
    }

    const updated = await client.query(
      `UPDATE crm_entries.opportunities
       SET sales_status = $3,
           status_changed_at = statement_timestamp(),
           accepted_at = CASE WHEN $3 = 'accepted' THEN statement_timestamp() END
       WHERE company_id = $1 AND id = $2 AND sales_status = $4`,
      [companyId, entryId, target, entry.sales_status],
    );
    if (updated.rowCount !== 1) {
      throw new ConflictException(
        'This opportunity changed. Refresh and retry.',
      );
    }

    if (target === 'accepted') {
      await client.query(
        `INSERT INTO crm_entries.jobs (company_id, opportunity_id)
       VALUES ($1, $2) ON CONFLICT (company_id, opportunity_id) DO NOTHING`,
        [companyId, entryId],
      );
    }
    return toEntry(await findPostgresEntry(client, companyId, entryId));
  });
}

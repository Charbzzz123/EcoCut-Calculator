import { ConflictException } from '@nestjs/common';
import type { Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import { findPostgresEntry, toEntry } from './postgres-entries';
import { requireNoCrewWork } from './postgres-job-booking-guards';

export function cancelPostgresJobBooking(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
) {
  const { companyId } = scope;
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const entry = await findPostgresEntry(client, companyId, entryId);
    const { calendar, execution } = entry;
    if (!calendar) return toEntry(entry);
    if (calendar.eventId) {
      throw new ConflictException(
        'This booking is linked to a calendar provider.',
      );
    }
    if (execution?.status === 'running' || execution?.status === 'completed') {
      throw new ConflictException(
        'Jobs with active or completed work cannot be unscheduled.',
      );
    }
    await requireNoCrewWork(client, companyId, entryId);
    const result = await client.query(
      `UPDATE crm_entries.jobs SET calendar = NULL
       WHERE company_id = $1 AND opportunity_id = $2 AND calendar = $3
         AND (calendar->>'start')::timestamptz > statement_timestamp()
         AND (execution->>'status') IS DISTINCT FROM 'running'
         AND (execution->>'status') IS DISTINCT FROM 'completed'`,
      [companyId, entryId, calendar],
    );
    if (result.rowCount !== 1) {
      throw new ConflictException(
        'Only a future booking can be removed. Refresh and check the booking.',
      );
    }
    return toEntry(await findPostgresEntry(client, companyId, entryId));
  });
}

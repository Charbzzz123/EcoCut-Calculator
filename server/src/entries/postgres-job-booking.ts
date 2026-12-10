import { ConflictException } from '@nestjs/common';
import type { Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import type { EntryCalendarDto } from './dto/create-entry.dto';
import { findPostgresEntry, toEntry } from './postgres-entries';
import { requireNoCrewWork } from './postgres-job-booking-guards';

export function recordPostgresJobBooking(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
  booking: Pick<EntryCalendarDto, 'start' | 'end'>,
) {
  const { companyId } = scope;
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const entry = await findPostgresEntry(client, companyId, entryId);
    const { calendar, execution } = entry;
    if (calendar) {
      if (
        !calendar.eventId &&
        calendar.start === booking.start &&
        calendar.end === booking.end
      ) {
        return toEntry(entry);
      }
      throw new ConflictException('This job already has a booking.');
    }
    if (entry.sales_status !== 'accepted') {
      throw new ConflictException(
        'Accept the opportunity before booking the job.',
      );
    }
    if (execution?.status === 'running' || execution?.status === 'completed') {
      throw new ConflictException(
        'Jobs with active or completed work cannot be booked.',
      );
    }
    await requireNoCrewWork(client, companyId, entryId);
    const update = await client.query(
      `UPDATE crm_entries.jobs SET calendar = $3
       WHERE company_id = $1 AND opportunity_id = $2 AND calendar IS NULL
         AND $4::timestamptz > statement_timestamp()`,
      [companyId, entryId, booking, booking.start],
    );
    if (update.rowCount !== 1) {
      throw new ConflictException(
        'Choose a future time for an unscheduled job.',
      );
    }
    return toEntry(await findPostgresEntry(client, companyId, entryId));
  });
}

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

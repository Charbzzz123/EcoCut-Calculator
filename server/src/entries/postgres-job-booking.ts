import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import type { EntryCalendarDto } from './dto/create-entry.dto';
import { findPostgresEntry, toEntry } from './postgres-entries';
import { requireNoCrewWork } from './postgres-job-booking-guards';

export interface PostgresBookingState {
  calendar: EntryCalendarDto | null;
  revision: string;
}

async function readBookingState(
  client: PoolClient,
  companyId: string,
  entryId: string,
): Promise<PostgresBookingState> {
  const { rows } = await client.query<PostgresBookingState>(
    `SELECT calendar, calendar_revision::text AS revision
     FROM crm_entries.jobs WHERE company_id = $1 AND opportunity_id = $2`,
    [companyId, entryId],
  );
  if (!rows[0]) throw new NotFoundException('Job not found.');
  return rows[0];
}

export function readPostgresJobBooking(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', (client) =>
    readBookingState(client, scope.companyId, entryId),
  );
}

export function reschedulePostgresJobBooking(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
  expectedRevision: string,
  booking: Pick<EntryCalendarDto, 'start' | 'end'>,
  reviewedStart?: string,
) {
  const { companyId } = scope;
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const current = await readBookingState(client, companyId, entryId);
    const { calendar, revision } = current;
    if (!calendar || calendar.eventId) {
      throw new ConflictException(
        'Only a local booking can be rescheduled here.',
      );
    }
    const sameWindow =
      Date.parse(calendar.start) === Date.parse(booking.start) &&
      Date.parse(calendar.end) === Date.parse(booking.end);
    if (
      sameWindow &&
      (revision === expectedRevision ||
        BigInt(revision) === BigInt(expectedRevision) + 1n)
    ) {
      return current;
    }
    if (revision !== expectedRevision) {
      throw new ConflictException(
        'The booking changed. Refresh before rescheduling.',
      );
    }
    const entry = await findPostgresEntry(client, companyId, entryId);
    if (
      entry.sales_status !== 'accepted' ||
      ['running', 'completed'].includes(entry.execution?.status ?? '')
    ) {
      throw new ConflictException(
        'Only accepted jobs without active or completed work can be rescheduled.',
      );
    }
    await requireNoCrewWork(client, companyId, entryId);
    const reviewed = reviewedStart === calendar.start;
    if (reviewed)
      await client.query("SELECT set_config('crm.reviewed_booking',$1,true)", [
        entryId,
      ]);
    const { rows } = await client.query<PostgresBookingState>(
      `UPDATE crm_entries.jobs SET calendar = calendar || $3::jsonb
       WHERE company_id = $1 AND opportunity_id = $2 AND calendar_revision = $4::bigint
         AND ($6::boolean OR (calendar->>'start')::timestamptz > statement_timestamp())
         AND $5::timestamptz > statement_timestamp()
       RETURNING calendar, calendar_revision::text AS revision`,
      [companyId, entryId, booking, expectedRevision, booking.start, reviewed],
    );
    if (!rows[0])
      throw new ConflictException(
        'Review the original appointment and choose a future time.',
      );
    return rows[0];
  });
}

export function recordPostgresJobBooking(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
  expectedRevision: string,
  booking: Pick<EntryCalendarDto, 'start' | 'end'>,
) {
  const { companyId } = scope;
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const entry = await findPostgresEntry(client, companyId, entryId);
    if (entry.sales_status !== 'accepted') {
      throw new ConflictException(
        'Accept the opportunity before booking the job.',
      );
    }
    const { calendar, revision } = await readBookingState(
      client,
      companyId,
      entryId,
    );
    const alreadyBooked =
      calendar &&
      !calendar.eventId &&
      calendar.start === booking.start &&
      calendar.end === booking.end &&
      BigInt(revision) === BigInt(expectedRevision) + 1n;
    if (alreadyBooked) return toEntry(entry);
    if (revision !== expectedRevision) {
      throw new ConflictException(
        'The booking changed. Refresh before choosing a time.',
      );
    }
    if (calendar) {
      throw new ConflictException('This job already has a booking.');
    }
    const { execution } = entry;
    if (execution?.status === 'running' || execution?.status === 'completed') {
      throw new ConflictException(
        'Jobs with active or completed work cannot be booked.',
      );
    }
    await requireNoCrewWork(client, companyId, entryId);
    const update = await client.query(
      `UPDATE crm_entries.jobs SET calendar = $3
       WHERE company_id = $1 AND opportunity_id = $2 AND calendar IS NULL
         AND $4::timestamptz > statement_timestamp()
         AND calendar_revision = $5::bigint`,
      [companyId, entryId, booking, booking.start, expectedRevision],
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
  expectedRevision: string,
) {
  const { companyId } = scope;
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const { calendar, revision } = await readBookingState(
      client,
      companyId,
      entryId,
    );
    const alreadyCancelled =
      !calendar && BigInt(revision) === BigInt(expectedRevision) + 1n;
    if (revision !== expectedRevision && !alreadyCancelled) {
      throw new ConflictException(
        'The booking changed. Refresh before cancelling.',
      );
    }
    const entry = await findPostgresEntry(client, companyId, entryId);
    if (!calendar) return toEntry(entry);
    const { execution } = entry;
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
         AND calendar_revision = $4::bigint
         AND (calendar->>'start')::timestamptz > statement_timestamp()
         AND (execution->>'status') IS DISTINCT FROM 'running'
         AND (execution->>'status') IS DISTINCT FROM 'completed'`,
      [companyId, entryId, calendar, expectedRevision],
    );
    if (result.rowCount !== 1) {
      throw new ConflictException(
        'Only a future booking can be removed. Refresh and check the booking.',
      );
    }
    return toEntry(await findPostgresEntry(client, companyId, entryId));
  });
}

import { ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import type { CompanyCalendarService } from '../calendar/company-calendar.service';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import type { EntryCalendarDto } from './dto/create-entry.dto';
import { findPostgresEntry } from './postgres-entries';
import { requireNoCrewWork } from './postgres-job-booking-guards';

type LinkedBooking = EntryCalendarDto & { eventId: string };

interface CancellationRequest {
  id: string;
  booking: LinkedBooking;
  calendar_id: string;
  provider_etag: string;
  expires_at: Date;
  confirmed_at: Date | null;
}

async function eligibleBooking(
  client: PoolClient,
  companyId: string,
  entryId: string,
): Promise<LinkedBooking> {
  const { calendar, execution } = await findPostgresEntry(
    client,
    companyId,
    entryId,
  );
  if (!calendar?.eventId || !(Date.parse(calendar.start) > Date.now())) {
    throw new ConflictException(
      'A future Google Calendar booking is required.',
    );
  }
  if (execution?.status === 'running' || execution?.status === 'completed') {
    throw new ConflictException(
      'Jobs with active or completed work cannot be unscheduled.',
    );
  }
  await requireNoCrewWork(client, companyId, entryId);
  return { ...calendar, eventId: calendar.eventId };
}

function requireSameBooking(expected: LinkedBooking, current: LinkedBooking) {
  if (!isDeepStrictEqual(expected, current)) {
    throw new ConflictException(
      'The job booking changed. Request a new preview.',
    );
  }
}

async function readRequest(
  client: PoolClient,
  companyId: string,
  jobId: string,
  id: string,
) {
  const {
    rows: [request],
  } = await client.query<CancellationRequest>(
    `SELECT id, booking, calendar_id, provider_etag, expires_at, confirmed_at
     FROM crm_entries.booking_cancellation_requests
     WHERE company_id = $1 AND job_id = $2 AND id = $3`,
    [companyId, jobId, id],
  );
  if (!request) throw new NotFoundException('Cancellation request not found.');
  return request;
}

export async function previewGoogleBookingCancellation(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
  calendars: CompanyCalendarService,
) {
  const { companyId, issuer, subject } = scope;
  const booking = await withOwnerCompanyTransaction(
    pool,
    scope,
    'read',
    (client) => eligibleBooking(client, companyId, entryId),
  );
  const revision = await calendars.verifyBooking(companyId, entryId, booking);
  const id = randomUUID();
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    requireSameBooking(
      booking,
      await eligibleBooking(client, companyId, entryId),
    );
    const {
      rows: [request],
    } = await client.query<{ expires_at: Date }>(
      `INSERT INTO crm_entries.booking_cancellation_requests
        (company_id, job_id, id, requester_issuer, requester_subject, booking, calendar_id, provider_etag)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING expires_at`,
      [
        companyId,
        entryId,
        id,
        issuer,
        subject,
        booking,
        revision.calendarId,
        revision.etag,
      ],
    );
    return {
      requestId: id,
      eventId: booking.eventId,
      eventRevision: revision.etag,
      start: booking.start,
      end: booking.end,
      expiresAt: request.expires_at.toISOString(),
    };
  });
}

export async function confirmGoogleBookingCancellation(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
  id: string,
  calendars: CompanyCalendarService,
) {
  const { companyId } = scope;
  const preview = await withOwnerCompanyTransaction(
    pool,
    scope,
    'read',
    async (client) => {
      const request = await readRequest(client, companyId, entryId, id);
      if (!request.confirmed_at) {
        if (request.expires_at.getTime() <= Date.now()) {
          throw new ConflictException('The cancellation preview expired.');
        }
        requireSameBooking(
          request.booking,
          await eligibleBooking(client, companyId, entryId),
        );
      }
      return request;
    },
  );
  if (preview.confirmed_at) return confirmed(id, preview.confirmed_at);

  const revision = await calendars.verifyBooking(
    companyId,
    entryId,
    preview.booking,
  );
  if (
    revision.calendarId !== preview.calendar_id ||
    revision.etag !== preview.provider_etag
  ) {
    throw new ConflictException(
      'The Google event changed. Request a new preview.',
    );
  }

  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const request = await readRequest(client, companyId, entryId, id);
    if (request.confirmed_at) return confirmed(id, request.confirmed_at);
    requireSameBooking(
      request.booking,
      await eligibleBooking(client, companyId, entryId),
    );

    try {
      const {
        rows: [updated],
      } = await client.query<{ confirmed_at: Date }>(
        `UPDATE crm_entries.booking_cancellation_requests
         SET confirmed_at = statement_timestamp()
         WHERE company_id = $1 AND job_id = $2 AND id = $3
           AND confirmed_at IS NULL AND expires_at > statement_timestamp()
         RETURNING confirmed_at`,
        [companyId, entryId, id],
      );
      if (!updated)
        throw new ConflictException('The cancellation preview expired.');
      return confirmed(id, updated.confirmed_at);
    } catch (error: unknown) {
      if (
        error &&
        typeof error === 'object' &&
        'constraint' in error &&
        error.constraint === 'one_confirmed_cancellation_per_job'
      ) {
        throw new ConflictException(
          'This job already has a confirmed cancellation request.',
        );
      }
      throw error;
    }
  });
}

function confirmed(requestId: string, confirmedAt: Date) {
  return {
    requestId,
    status: 'confirmed' as const,
    confirmedAt: confirmedAt.toISOString(),
  };
}

// Record the attempt before contacting the delete endpoint so a crash can be retried.
export async function executeGoogleBookingCancellation(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
  id: string,
  calendars: CompanyCalendarService,
) {
  const { companyId } = scope;
  const keys = [companyId, entryId, id];
  const readExecution = async (client: PoolClient) => {
    const { rows } = await client.query<{ completed_at: Date | null }>(
      `SELECT completed_at FROM crm_entries.booking_cancellation_executions
       WHERE company_id = $1 AND job_id = $2 AND request_id = $3`,
      keys,
    );
    return rows[0];
  };

  const previous = await withOwnerCompanyTransaction(
    pool,
    scope,
    'write',
    async (client) => {
      const request = await readRequest(client, companyId, entryId, id);
      if (!request.confirmed_at)
        throw new ConflictException(
          'Confirm cancellation before executing it.',
        );
      const execution = await readExecution(client);
      if (execution?.completed_at) return execution.completed_at;
      calendars.assertCancellationEnabled(companyId, request.calendar_id);
      if (execution) return null;

      requireSameBooking(
        request.booking,
        await eligibleBooking(client, companyId, entryId),
      );
      const revision = await calendars.verifyBooking(
        companyId,
        entryId,
        request.booking,
        true,
      );
      if (
        revision.calendarId !== request.calendar_id ||
        revision.etag !== request.provider_etag
      ) {
        throw new ConflictException(
          'The Google event changed after confirmation.',
        );
      }
      await client.query(
        `INSERT INTO crm_entries.booking_cancellation_executions (company_id, job_id, request_id)
       VALUES ($1, $2, $3)`,
        keys,
      );
      return null;
    },
  );
  if (previous) return cancelled(id, previous);

  // The company write lock keeps crew work and booking changes out of this window.
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const request = await readRequest(client, companyId, entryId, id);
    const execution = await readExecution(client);
    if (execution?.completed_at) return cancelled(id, execution.completed_at);
    if (!execution)
      throw new ConflictException(
        'The cancellation attempt could not be found.',
      );
    requireSameBooking(
      request.booking,
      await eligibleBooking(client, companyId, entryId),
    );
    await calendars.deleteVerifiedSyntheticBooking(companyId, {
      calendarId: request.calendar_id,
      etag: request.provider_etag,
      eventId: request.booking.eventId,
    });
    const {
      rows: [updated],
    } = await client.query<{ completed_at: Date }>(
      `UPDATE crm_entries.booking_cancellation_executions
       SET completed_at = statement_timestamp()
       WHERE company_id = $1 AND job_id = $2 AND request_id = $3
       RETURNING completed_at`,
      keys,
    );
    const result = await client.query(
      `UPDATE crm_entries.jobs SET calendar = NULL
       WHERE company_id = $1 AND opportunity_id = $2 AND calendar = $3`,
      [companyId, entryId, request.booking],
    );
    if (result.rowCount !== 1)
      throw new ConflictException('The job booking changed.');
    return cancelled(id, updated.completed_at);
  });
}

function cancelled(requestId: string, completedAt: Date) {
  return {
    requestId,
    status: 'cancelled' as const,
    completedAt: completedAt.toISOString(),
  };
}

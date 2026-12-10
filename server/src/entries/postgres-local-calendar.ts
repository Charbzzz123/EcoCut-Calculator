import type { Pool } from 'pg';
import type { CalendarRange } from '../calendar/calendar-range';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';

export interface LocalCalendarBooking {
  entryId: string;
  start: Date;
  end: Date;
  revision: string;
}

// Legacy bookings may have explicit offsets. Require a zone before casting.
const zonedTimestamp =
  '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{1,3})?(Z|[+-][0-9]{2}:[0-9]{2})$';

export function listPostgresLocalBookings(
  pool: Pool,
  scope: CompanyScope,
  range: CalendarRange,
  page: { limit: number; after: string | null },
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) => {
    const { rows } = await client.query<LocalCalendarBooking>(
      `SELECT job.opportunity_id AS "entryId", times.start_at AS start,
              times.end_at AS end, job.calendar_revision::text AS revision
       FROM crm_entries.jobs AS job
       CROSS JOIN LATERAL (
         SELECT CASE
                  WHEN job.calendar->>'start' ~ $6
                    AND pg_input_is_valid(job.calendar->>'start', 'timestamp with time zone')
                  THEN (job.calendar->>'start')::timestamptz
                END AS start_at,
                CASE
                  WHEN job.calendar->>'end' ~ $6
                    AND pg_input_is_valid(job.calendar->>'end', 'timestamp with time zone')
                  THEN (job.calendar->>'end')::timestamptz
                END AS end_at
       ) AS times
       WHERE job.company_id = $1
         AND ($2::text IS NULL OR job.opportunity_id > $2)
         AND job.calendar IS NOT NULL
         AND NULLIF(job.calendar->>'eventId', '') IS NULL
         AND times.start_at < times.end_at
         AND times.start_at < $4::timestamptz AND times.end_at > $3::timestamptz
       ORDER BY job.opportunity_id
       LIMIT $5`,
      [
        scope.companyId,
        page.after,
        range.timeMin,
        range.timeMax,
        page.limit + 1,
        zonedTimestamp,
      ],
    );
    const records = rows.slice(0, page.limit);
    return {
      records,
      nextCursor:
        rows.length > page.limit ? (records.at(-1)?.entryId ?? null) : null,
    };
  });
}

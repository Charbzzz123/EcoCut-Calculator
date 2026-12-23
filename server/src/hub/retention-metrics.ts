import { BadRequestException } from '@nestjs/common';
import type { Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';

function day(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < '1900-01-01' ||
    value > '2100-12-31' ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new BadRequestException('Invalid reporting date.');
  return value;
}
export function retentionMetrics(
  pool: Pool,
  scope: CompanyScope,
  input: {
    priorFrom: unknown;
    priorTo: unknown;
    from: unknown;
    to: unknown;
    service?: unknown;
  },
) {
  const priorFrom = day(input.priorFrom),
    priorTo = day(input.priorTo),
    from = day(input.from),
    to = day(input.to);
  if (
    priorFrom > priorTo ||
    priorTo >= from ||
    from > to ||
    (input.service !== undefined &&
      (typeof input.service !== 'string' ||
        !input.service.trim() ||
        input.service.length > 100))
  )
    throw new BadRequestException(
      'Choose non-overlapping periods in chronological order.',
    );
  const service =
    typeof input.service === 'string' ? input.service.trim() : null;
  return withOwnerCompanyTransaction(pool, scope, 'read', async (db) => {
    const zone =
      (
        await db.query<{ zone: string }>(
          'SELECT time_zone AS zone FROM crm_entries.inactivity_settings WHERE company_id=$1 ORDER BY revision DESC LIMIT 1',
          [scope.companyId],
        )
      ).rows[0]?.zone ?? 'UTC';
    const result = (
      await db.query<{
        prior: number;
        current: number;
        returning: number;
        selected: number;
        attempted: number;
        reached: number;
        interested: number;
        callbackBooked: number;
        independentBooked: number;
      }>(
        `WITH completed AS (
      SELECT o.client_id,CASE WHEN j.execution->>'endedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$'
        AND pg_input_is_valid(j.execution->>'endedAt','timestamp with time zone')
        THEN timezone($2,(j.execution->>'endedAt')::timestamptz)::date END AS day
      FROM crm_entries.opportunities o JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
      WHERE o.company_id=$1 AND j.execution->>'status'='completed'
        AND ($7::text IS NULL OR lower(trim(o.legacy_entry->'form'->>'jobType'))=lower($7))
    ), work AS (
      SELECT client_id,bool_or(day BETWEEN $3::date AND $4::date) AS prior,
        bool_or(day BETWEEN $5::date AND $6::date) AS current FROM completed GROUP BY client_id
    ), selected AS (
      SELECT DISTINCT m.client_id FROM crm_entries.callback_members m JOIN crm_entries.callback_rounds r
        ON (r.company_id,r.id)=(m.company_id,m.round_id)
      WHERE m.company_id=$1 AND timezone($2,r.created_at)::date BETWEEN $5::date AND $6::date
        AND ($7::text IS NULL OR lower(trim(r.service))=lower($7))
    ), attempts AS (
      SELECT e.*,sum(CASE WHEN revision=1 OR command->>'advance'='true' THEN 1 ELSE 0 END)
        OVER(PARTITION BY round_id,client_id ORDER BY revision) AS attempt
      FROM crm_entries.callback_outcomes e WHERE e.company_id=$1
    ), effective AS (
      SELECT DISTINCT ON (round_id,client_id,attempt) round_id,client_id,attempt,outcome,
        min(recorded_at) OVER(PARTITION BY round_id,client_id,attempt) AS occurred
      FROM attempts ORDER BY round_id,client_id,attempt,revision DESC
    ), activity AS (
      SELECT e.client_id,e.outcome FROM effective e JOIN crm_entries.callback_rounds r
        ON r.company_id=$1 AND r.id=e.round_id
      WHERE timezone($2,e.occurred)::date BETWEEN $5::date AND $6::date
        AND ($7::text IS NULL OR lower(trim(r.service))=lower($7))
    ), bookings AS (
      SELECT o.client_id, CASE WHEN j.calendar->>'start' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$'
        AND pg_input_is_valid(j.calendar->>'start','timestamp with time zone')
        THEN timezone($2,(j.calendar->>'start')::timestamptz)::date END AS day,
        EXISTS(SELECT 1 FROM crm_entries.callback_work w WHERE (w.company_id,w.opportunity_id)=(o.company_id,o.id)
          AND w.booked AND jsonb_typeof(w.command->'booking')='object') AS converted
      FROM crm_entries.opportunities o JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
      WHERE o.company_id=$1 AND o.sales_status='accepted' AND j.calendar IS NOT NULL
        AND j.execution->>'status' IS DISTINCT FROM 'completed'
        AND ($7::text IS NULL OR lower(trim(o.legacy_entry->'form'->>'jobType'))=lower($7))
    )
    SELECT (SELECT count(*)::int FROM work WHERE prior) AS prior,
      (SELECT count(*)::int FROM work WHERE current) AS current,
      (SELECT count(*)::int FROM work WHERE prior AND current) AS returning,
      (SELECT count(*)::int FROM selected) AS selected,
      (SELECT count(DISTINCT client_id)::int FROM activity WHERE outcome NOT IN ('review')) AS attempted,
      (SELECT count(DISTINCT client_id)::int FROM activity WHERE outcome IN ('interested','booked','book-later','skip-season','skip-all','do-not-contact')) AS reached,
      (SELECT count(DISTINCT client_id)::int FROM activity WHERE outcome IN ('interested','booked')) AS interested,
      (SELECT count(DISTINCT client_id)::int FROM bookings WHERE converted AND day BETWEEN $5::date AND $6::date) AS "callbackBooked",
      (SELECT count(DISTINCT client_id)::int FROM bookings WHERE NOT converted AND day BETWEEN $5::date AND $6::date) AS "independentBooked"`,
        [scope.companyId, zone, priorFrom, priorTo, from, to, service],
      )
    ).rows[0];
    return {
      periods: { priorFrom, priorTo, from, to, service, timeZone: zone },
      counts: result,
      returningRate: result.prior ? result.returning / result.prior : null,
    };
  });
}

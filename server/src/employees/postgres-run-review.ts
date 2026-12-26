import type { Pool } from 'pg';
import { companyZone } from '../entries/postgres-dispatch';
import {
  withOwnerCompanyTransaction,
  type CompanyScope,
} from '../postgres/company-transaction';

// Assignment hours initially contain the planned duration. Only matched, closed
// clocks contribute to recorded labor. Never substitute the current pay rate.
const shifts = `WITH shifts AS (
  SELECT h.id, h.job_id, h.legacy_record AS detail,
    h.assignment_id AS run,
    r.legacy_record->>'fullName' AS name,
    h.status='scheduled' AND h.legacy_record->>'runStartedAt' IS NOT NULL
      AND h.legacy_record->>'runEndedAt' IS NULL AS active,
    CASE WHEN NULLIF(h.legacy_record->>'runStartedAt','') IS NOT NULL
      AND NULLIF(h.legacy_record->>'runEndedAt','') IS NOT NULL AND h.status='completed' AND h.hours_worked=t.hours
      AND h.legacy_record->>'runStartedAt'=t.legacy_record->>'clockInAt'
      AND h.legacy_record->>'runEndedAt'=t.legacy_record->>'clockOutAt'
      THEN t.hours END AS recorded,
    h.status
  FROM crm_crew.history h
  JOIN crm_crew.roster r ON (r.company_id,r.id)=(h.company_id,h.employee_id)
  LEFT JOIN crm_crew.hours t ON
     (t.company_id,t.id,t.history_id,t.employee_id,t.assignment_id)=
     (h.company_id,h.linked_hours_id,h.id,h.employee_id,h.assignment_id)
     AND t.job_id IS NOT DISTINCT FROM h.job_id
     AND t.source='assignment'
  WHERE h.company_id=$1 AND h.assignment_id IS NOT NULL AND ($2::text IS NULL OR h.job_id=$2)
)`;

export function readRunReview(
  pool: Pool,
  scope: CompanyScope,
  job: string | null,
  summary: boolean,
  limit: number,
  after: string | null,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (db) => {
    if (summary) {
      const { rows } = await db.query<{
        hours: number;
        open: number;
        unverified: number;
      }>(
        shifts +
          ` SELECT COALESCE(sum(recorded),0)::float8 AS hours,
          count(*) FILTER (WHERE active)::int AS open,
          count(*) FILTER (WHERE status='completed' AND recorded IS NULL)::int AS unverified
          FROM shifts`,
        [scope.companyId, job],
      );
      return rows[0];
    }
    // Page whole assignments, including early departures, even at a page boundary.
    const { rows } = await db.query<{ id: string; members: unknown[] }>(
      shifts +
        `, ranked AS (
        SELECT run, row_number() OVER (ORDER BY bool_or(active) DESC,
          max(COALESCE(detail->>'runStartedAt',detail->>'scheduledStart')) DESC NULLS LAST,run) AS position
        FROM shifts GROUP BY run
      ), page AS (
        SELECT * FROM ranked WHERE $3::text IS NULL OR position>(SELECT position FROM ranked WHERE run=$3)
        ORDER BY position LIMIT $4
      )
      SELECT s.run AS id, max(s.job_id) AS "jobId",
        max(COALESCE(detail->>'displayLabel',detail->>'siteLabel')) AS "displayLabel",
        max(detail->>'address') AS address,
        jsonb_agg(jsonb_build_object('id',s.id,'name',name,'active',active,'status',status,
          'start',detail->>'runStartedAt','end',detail->>'runEndedAt',
          'note',detail->>'runClockOutReason','hours',recorded)
          ORDER BY active DESC,name,s.id) AS members
      FROM page JOIN shifts s USING (run)
      GROUP BY s.run,page.position ORDER BY page.position`,
      [scope.companyId, job, after, limit + 1],
    );
    const {
      rows: [clock],
    } = await db.query<{ zone: string }>(`SELECT ${companyZone} AS zone`, [
      scope.companyId,
    ]);
    return {
      records: rows.slice(0, limit),
      timeZone: clock.zone,
      nextCursor: rows.length > limit ? rows[limit - 1].id : null,
    };
  });
}

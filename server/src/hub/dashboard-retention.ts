import { callbackPhoneReviewSql } from '../entries/callback-phone';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';

const actor =
  "(SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true))";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export interface InactivitySettings {
  revision: number;
  months: number | null;
  timeZone: string;
}
async function settings(
  db: PoolClient,
  company: string,
): Promise<InactivitySettings> {
  return (
    (
      await db.query<InactivitySettings>(
        `SELECT revision,months,time_zone AS "timeZone"
    FROM crm_entries.inactivity_settings WHERE company_id=$1 ORDER BY revision DESC LIMIT 1`,
        [company],
      )
    ).rows[0] ?? { revision: 0, months: 12, timeZone: 'UTC' }
  );
}
const activitySql = `WITH activity AS (
 SELECT c.id,concat_ws(' ',c.contact->>'firstName',c.contact->>'lastName') AS name,
   greatest(w.last_work, p.last_contact) AS last_on
 FROM crm_entries.clients c
 LEFT JOIN LATERAL (
   SELECT max(CASE WHEN j.execution->>'endedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$'
      AND pg_input_is_valid(j.execution->>'endedAt','timestamp with time zone')
     THEN timezone($2,(j.execution->>'endedAt')::timestamptz)::date END) AS last_work
   FROM crm_entries.opportunities o JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
   WHERE o.company_id=c.company_id AND o.client_id=c.id AND j.execution->>'status'='completed'
 ) w ON true
 LEFT JOIN LATERAL (
   SELECT max(timezone($2,e.recorded_at)::date) AS last_contact FROM (
     SELECT DISTINCT ON (round_id) outcome,recorded_at FROM crm_entries.callback_outcomes
     WHERE company_id=c.company_id AND client_id=c.id ORDER BY round_id,revision DESC
   ) e WHERE e.outcome IN ('interested','booked','book-later','skip-season','skip-all','do-not-contact')
 ) p ON true
 WHERE c.company_id=$1
 ), classified AS (
 SELECT *, CASE WHEN last_on IS NULL THEN 'missing' WHEN last_on <= (timezone($2,statement_timestamp())::date - make_interval(months=>$3::int))::date
 THEN 'inactive' ELSE 'recent' END AS kind FROM activity
 )`;
const dueFrom = `FROM crm_entries.reminders r LEFT JOIN crm_entries.clients c ON (c.company_id,c.id)=(r.company_id,r.client_id) JOIN LATERAL(SELECT * FROM crm_entries.reminder_events e
      WHERE (e.company_id,e.reminder_id)=(r.company_id,r.id) ORDER BY revision DESC LIMIT 1) e ON true
    LEFT JOIN LATERAL(SELECT preferences FROM crm_entries.retention_events p
      WHERE p.company_id=r.company_id AND p.client_id=r.client_id ORDER BY revision DESC LIMIT 1) p ON true
    WHERE r.company_id=$1 AND e.status='pending' AND (r.kind='task' OR
      (NOT ${callbackPhoneReviewSql} AND p.preferences->>'permission'='granted' AND NOT coalesce((p.preferences->>'doNotContact')::boolean,false)
       AND NOT coalesce((p.preferences->>'callsOnly')::boolean,false)))`;
export async function retentionDashboard(db: PoolClient, company: string) {
  const s = await settings(db, company);
  const due = (
    await db.query<{ today: number; overdue: number }>(
      `SELECT
    count(*) FILTER(WHERE e.due_on=timezone($2,statement_timestamp())::date)::int AS today,
    count(*) FILTER(WHERE e.due_on<timezone($2,statement_timestamp())::date)::int AS overdue
    ` + dueFrom,
      [company, s.timeZone],
    )
  ).rows[0];
  const counts =
    s.months === null
      ? null
      : (
          await db.query<{ inactive: number; missing: number }>(
            activitySql +
              ` SELECT count(*) FILTER(WHERE kind='inactive')::int AS inactive,count(*) FILTER(WHERE kind='missing')::int AS missing FROM classified`,
            [company, s.timeZone, s.months],
          )
        ).rows[0];
  return { settings: s, due, inactivity: counts };
}
export function retentionPage(
  pool: Pool,
  scope: CompanyScope,
  kind: string,
  after: string | undefined,
) {
  const dueKind = kind === 'today' || kind === 'overdue';
  if (
    (!dueKind && !['inactive', 'missing'].includes(kind)) ||
    (after !== undefined && !(dueKind ? uuid : /^[a-f0-9]{64}$/).test(after))
  )
    throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, scope, 'read', async (db) => {
    const s = await settings(db, scope.companyId);
    if (dueKind) {
      const rows = (
        await db.query<{ id: string; name: string; lastOn: string }>(
          `SELECT r.id,e.title AS name,e.due_on::text AS "lastOn" ` +
            dueFrom +
            ` AND e.due_on ${kind === 'today' ? '=' : '<'} timezone($2,statement_timestamp())::date
          AND ($3::uuid IS NULL OR r.id>$3::uuid) ORDER BY r.id LIMIT 26`,
          [scope.companyId, s.timeZone, after ?? null],
        )
      ).rows;
      return {
        records: rows.slice(0, 25),
        nextCursor: rows.length > 25 ? rows[24].id : null,
      };
    }
    if (s.months === null) return { records: [], nextCursor: null };
    const rows = (
      await db.query<{ id: string; name: string; lastOn: string | null }>(
        activitySql +
          ` SELECT id,name,last_on::text AS "lastOn" FROM classified WHERE kind=$4 AND ($5::text IS NULL OR id>$5) ORDER BY id LIMIT 26`,
        [scope.companyId, s.timeZone, s.months, kind, after ?? null],
      )
    ).rows;
    return {
      records: rows.slice(0, 25),
      nextCursor: rows.length > 25 ? rows[24].id : null,
    };
  });
}
export function saveInactivitySettings(
  pool: Pool,
  scope: CompanyScope,
  body: unknown,
) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new BadRequestException();
  const v = body as Record<string, unknown>;
  if (
    Object.keys(v).some(
      (k) => !['requestId', 'revision', 'months', 'timeZone'].includes(k),
    ) ||
    typeof v.requestId !== 'string' ||
    !uuid.test(v.requestId) ||
    !Number.isSafeInteger(v.revision) ||
    Number(v.revision) < 0 ||
    Number(v.revision) > 2147483646 ||
    (v.months !== null &&
      (!Number.isInteger(v.months) ||
        Number(v.months) < 1 ||
        Number(v.months) > 120)) ||
    typeof v.timeZone !== 'string' ||
    v.timeZone.length > 100 ||
    (v.timeZone !== 'UTC' && !v.timeZone.includes('/'))
  )
    throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, scope, 'write', async (db) => {
    const prior = (
      await db.query<InactivitySettings>(
        'SELECT revision,months,time_zone AS "timeZone" FROM crm_entries.inactivity_settings WHERE company_id=$1 AND request_id=$2',
        [scope.companyId, v.requestId],
      )
    ).rows[0];
    if (prior) {
      if (
        prior.revision !== Number(v.revision) + 1 ||
        prior.months !== v.months ||
        prior.timeZone !== v.timeZone
      )
        throw new ConflictException();
      return prior;
    }
    if (
      !(
        await db.query('SELECT 1 FROM pg_timezone_names WHERE name=$1', [
          v.timeZone,
        ])
      ).rowCount
    )
      throw new BadRequestException('Choose a valid time zone.');
    const current = await settings(db, scope.companyId);
    if (current.revision !== v.revision)
      throw new ConflictException('Settings changed. Refresh.');
    await db.query(
      `INSERT INTO crm_entries.inactivity_settings(company_id,revision,request_id,months,time_zone,actor_id)
      VALUES($1,$2,$3,$4,$5,${actor})`,
      [
        scope.companyId,
        current.revision + 1,
        v.requestId,
        v.months,
        v.timeZone,
      ],
    );
    return {
      revision: current.revision + 1,
      months: v.months,
      timeZone: v.timeZone,
    };
  });
}

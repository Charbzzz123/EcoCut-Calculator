import { callbackPhoneReviewSql } from './callback-phone';
export const customerPreviewSql = `WITH completions AS (
      SELECT o.client_id,CASE WHEN j.execution->>'endedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(Z|[+-][0-9]{2}:[0-9]{2})$'
        AND pg_input_is_valid(j.execution->>'endedAt','timestamp with time zone')
        THEN timezone(coalesce((SELECT time_zone FROM crm_entries.inactivity_settings WHERE company_id=$1 ORDER BY revision DESC LIMIT 1),'UTC'),
          (j.execution->>'endedAt')::timestamptz)::date END AS day
      FROM crm_entries.opportunities o JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
      WHERE o.company_id=$1 AND j.execution->>'status'='completed'
        AND ($4::text IS NULL OR lower(trim(o.legacy_entry->'form'->>'jobType'))=lower(trim($4)))
    ), matches AS (
      SELECT client_id,max(day) FILTER (WHERE day BETWEEN $2::date AND $3::date)::text AS completed,
        count(*) FILTER (WHERE day IS NULL) AS missing
      FROM completions GROUP BY client_id
      HAVING bool_or(day BETWEEN $2::date AND $3::date) OR bool_or(day IS NULL)
    ), classified AS (
    SELECT c.id,concat_ws(' ',c.contact->>'firstName',c.contact->>'lastName') AS name,m.completed,
      CASE WHEN coalesce((p.preferences->>'doNotContact')::boolean,false) OR coalesce((p.preferences->>'callsOnly')::boolean,false) OR p.preferences->>'permission'='denied' THEN 'restricted'
       WHEN ${callbackPhoneReviewSql} OR m.completed IS NULL OR m.missing>0 OR coalesce(p.preferences->>'permission','unknown')<>'granted' THEN 'review'
       WHEN EXISTS(SELECT 1 FROM crm_entries.opportunities o LEFT JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
         WHERE o.company_id=$1 AND o.client_id=c.id AND (o.sales_status='open' OR (o.sales_status='accepted' AND j.execution->>'status' IS DISTINCT FROM 'completed'))
          AND ($4::text IS NULL OR lower(trim(o.legacy_entry->'form'->>'jobType'))=lower(trim($4)))) THEN 'existing work'
       WHEN EXISTS(SELECT 1 FROM crm_entries.reminders r JOIN LATERAL (SELECT status FROM crm_entries.reminder_events e WHERE (e.company_id,e.reminder_id)=(r.company_id,r.id) ORDER BY revision DESC LIMIT 1) e ON true WHERE r.company_id=$1 AND r.client_id=c.id AND r.kind='callback' AND e.status='pending') THEN 'callback pending'
       ELSE 'eligible' END AS reason
    FROM matches m JOIN crm_entries.clients c ON c.company_id=$1 AND c.id=m.client_id
    LEFT JOIN LATERAL (SELECT preferences FROM crm_entries.retention_events WHERE company_id=$1 AND client_id=c.id ORDER BY revision DESC LIMIT 1) p ON true
    ), counted AS (
      SELECT *, count(*) OVER ()::int AS total,
        count(*) FILTER (WHERE reason='eligible') OVER ()::int AS eligible
      FROM classified
    )
    SELECT * FROM counted WHERE ($5::text IS NULL OR id>$5) ORDER BY id LIMIT 101`;
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { advanceReminderSeries } from './postgres-reminder-series';
import type { Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const clientId = /^[a-f0-9]{64}$/;
const actor =
  "(SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true))";
export interface Preferences {
  permission: string;
  doNotContact: boolean;
  callsOnly: boolean;
  emailOptOut: boolean;
  smsOptOut: boolean;
}
export interface PreferenceRow {
  revision: number;
  preferences: Preferences;
  reason: string;
  recordedAt?: Date;
}
export interface ReminderRow {
  id: string;
  clientId: string | null;
  clientName: string;
  kind: string;
  revision: number;
  title: string;
  dueOn: string;
  notes: string;
  status: string;
  seriesId?: string | null;
  assigneeId?: string | null;
}
export interface SeasonRow {
  revision: number;
  seasons: { name: string; startOn: string }[];
}
export interface PreviewRow {
  id: string;
  name: string;
  completed: string | null;
  reason: string;
  total: number;
  eligible: number;
}
type Input = Record<string, unknown>;
function input(body: unknown, fields: string[]): Input {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new BadRequestException();
  const v = body as Input;
  if (
    Object.keys(v).some(
      (k) => !['requestId', 'revision', ...fields].includes(k),
    ) ||
    typeof v.requestId !== 'string' ||
    !uuid.test(v.requestId) ||
    !Number.isSafeInteger(v.revision) ||
    Number(v.revision) < 0 ||
    Number(v.revision) > 2147483646
  )
    throw new BadRequestException();
  return v;
}
function requireText(v: unknown, max: number) {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max)
    throw new BadRequestException();
  return v.trim();
}
function date(v: unknown) {
  if (
    typeof v !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    v < '1900-01-01' ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString().slice(0, 10) !== v
  )
    throw new BadRequestException();
  return v;
}
const suppressed = `EXISTS (
 SELECT 1 FROM crm_communications.runtime_suppressions x
 WHERE x.company_id=c.company_id AND x.channel=$3 AND x.value =
 CASE WHEN $3='email' THEN lower(btrim(c.contact->>'email'))
 ELSE regexp_replace(regexp_replace(c.contact->>'phone','[^0-9]','','g'),'^1([0-9]{10})$','\\1') END
 UNION ALL
 SELECT 1 FROM crm_communications.records x WHERE x.company_id=c.company_id AND x.kind='suppression'
 AND x.payload #>> '{record,channel}'=$3 AND
 CASE WHEN $3='email' THEN lower(btrim(x.payload #>> '{record,value}')) ELSE
 regexp_replace(regexp_replace(x.payload #>> '{record,value}','[^0-9]','','g'),'^1([0-9]{10})$','\\1') END =
 CASE WHEN $3='email' THEN lower(btrim(c.contact->>'email')) ELSE
 regexp_replace(regexp_replace(c.contact->>'phone','[^0-9]','','g'),'^1([0-9]{10})$','\\1') END
)`;
async function channelRestrictions(
  db: import('pg').PoolClient,
  company: string,
  id: string,
) {
  const result = await Promise.all(
    ['email', 'sms'].map((channel) =>
      db.query<{ blocked: boolean }>(
        `SELECT ${suppressed} AS blocked FROM crm_entries.clients c WHERE c.company_id=$1 AND c.id=$2`,
        [company, id, channel],
      ),
    ),
  );
  return {
    emailOptOut: !!result[0].rows[0]?.blocked,
    smsOptOut: !!result[1].rows[0]?.blocked,
  };
}
export function readPreference(pool: Pool, s: CompanyScope, id: string) {
  return withOwnerCompanyTransaction(pool, s, 'read', async (db) => {
    const client = (
      await db.query<{ name: string; phoneReview: boolean }>(
        `SELECT concat_ws(' ',contact->>'firstName',contact->>'lastName') AS name,${callbackPhoneReviewSql} AS "phoneReview" FROM crm_entries.clients c WHERE company_id=$1 AND id=$2`,
        [s.companyId, id],
      )
    ).rows[0];
    if (!client) throw new NotFoundException();
    const current = (
      await db.query<PreferenceRow>(
        'SELECT revision,preferences,reason,recorded_at AS "recordedAt" FROM crm_entries.retention_events WHERE company_id=$1 AND client_id=$2 ORDER BY revision DESC LIMIT 1',
        [s.companyId, id],
      )
    ).rows[0] ?? {
      revision: 0,
      preferences: {
        permission: 'unknown',
        doNotContact: false,
        callsOnly: false,
        emailOptOut: false,
        smsOptOut: false,
      },
    };
    const restrictions = await channelRestrictions(db, s.companyId, id);
    return {
      ...current,
      clientName: client.name,
      phoneReview: client.phoneReview,
      preferences: {
        ...current.preferences,
        emailOptOut:
          current.preferences.emailOptOut || restrictions.emailOptOut,
        smsOptOut: current.preferences.smsOptOut || restrictions.smsOptOut,
      },
    };
  });
}
export function setPreference(
  pool: Pool,
  s: CompanyScope,
  id: string,
  body: unknown,
) {
  const v = input(body, ['preferences', 'reason']);
  const reason = requireText(v.reason, 1000);
  const p = v.preferences as Input;
  if (
    !p ||
    typeof p !== 'object' ||
    Array.isArray(p) ||
    Object.keys(p).some(
      (k) =>
        ![
          'permission',
          'doNotContact',
          'callsOnly',
          'emailOptOut',
          'smsOptOut',
        ].includes(k),
    ) ||
    !['unknown', 'granted', 'denied'].includes(String(p.permission)) ||
    ['doNotContact', 'callsOnly', 'emailOptOut', 'smsOptOut'].some(
      (k) => typeof p[k] !== 'boolean',
    )
  )
    throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, s, 'write', async (db) => {
    if (
      !(
        await db.query(
          'SELECT 1 FROM crm_entries.clients WHERE company_id=$1 AND id=$2',
          [s.companyId, id],
        )
      ).rowCount
    )
      throw new NotFoundException();
    const restrictions = await channelRestrictions(db, s.companyId, id);
    if (
      (restrictions.emailOptOut && !p.emailOptOut) ||
      (restrictions.smsOptOut && !p.smsOptOut)
    )
      throw new ConflictException(
        'Manage existing channel suppressions in Communications.',
      );
    const prior = (
      await db.query<PreferenceRow & { client_id: string }>(
        'SELECT client_id,revision,preferences,reason FROM crm_entries.retention_events WHERE company_id=$1 AND request_id=$2',
        [s.companyId, v.requestId],
      )
    ).rows[0];
    if (prior) {
      if (
        prior.client_id !== id ||
        prior.revision !== Number(v.revision) + 1 ||
        !isDeepStrictEqual(prior.preferences, p) ||
        prior.reason !== reason
      )
        throw new ConflictException();
      return prior;
    }
    const rev = Number(
      (
        await db.query<{ revision: number }>(
          'SELECT coalesce(max(revision),0) AS revision FROM crm_entries.retention_events WHERE company_id=$1 AND client_id=$2',
          [s.companyId, id],
        )
      ).rows[0].revision,
    );
    if (rev !== v.revision)
      throw new ConflictException('Preferences changed. Refresh.');
    return (
      await db.query<PreferenceRow>(
        `INSERT INTO crm_entries.retention_events(company_id,client_id,revision,request_id,preferences,reason,actor_id)
      VALUES($1,$2,$3,$4,$5,$6,${actor}) RETURNING revision,preferences,reason`,
        [s.companyId, id, rev + 1, v.requestId, p, reason],
      )
    ).rows[0];
  });
}
export function listReminders(pool: Pool, s: CompanyScope) {
  return withOwnerCompanyTransaction(
    pool,
    s,
    'read',
    async (db) =>
      (
        await db.query<ReminderRow>(
          `SELECT r.id,r.client_id AS "clientId",concat_ws(' ',c.contact->>'firstName',c.contact->>'lastName') AS "clientName",r.kind,e.revision,e.title,e.due_on::text AS "dueOn",e.notes,
    i.series_id AS "seriesId",CASE WHEN i.assignee_id IN (SELECT crm_access.reminder_assignees($1)) THEN i.assignee_id END AS "assigneeId",CASE WHEN r.kind='callback' AND e.status='pending' AND
      (${callbackPhoneReviewSql} OR coalesce(p.preferences->>'permission','unknown')<>'granted' OR coalesce((p.preferences->>'doNotContact')::boolean,false) OR coalesce((p.preferences->>'callsOnly')::boolean,false))
      THEN 'review' ELSE e.status END AS status
    FROM crm_entries.reminders r JOIN LATERAL (SELECT * FROM crm_entries.reminder_events e WHERE (e.company_id,e.reminder_id)=(r.company_id,r.id) ORDER BY revision DESC LIMIT 1) e ON true
    LEFT JOIN LATERAL (SELECT preferences FROM crm_entries.retention_events p WHERE p.company_id=r.company_id AND p.client_id=r.client_id ORDER BY revision DESC LIMIT 1) p ON true
    LEFT JOIN crm_entries.clients c ON (c.company_id,c.id)=(r.company_id,r.client_id)
    LEFT JOIN crm_entries.reminder_series_items i ON (i.company_id,i.reminder_id)=(r.company_id,r.id)
    WHERE r.company_id=$1 ORDER BY e.due_on,r.id`,
          [s.companyId],
        )
      ).rows,
  );
}
export function changeReminder(
  pool: Pool,
  s: CompanyScope,
  id: string,
  body: unknown,
) {
  if (!uuid.test(id)) throw new BadRequestException();
  const v = input(body, [
    'clientId',
    'kind',
    'title',
    'dueOn',
    'notes',
    'status',
  ]);
  const title = requireText(v.title, 200),
    dueOn = date(v.dueOn);
  if (
    !['task', 'callback'].includes(String(v.kind)) ||
    !['pending', 'complete'].includes(String(v.status)) ||
    (v.clientId !== null &&
      (typeof v.clientId !== 'string' || !clientId.test(v.clientId))) ||
    (v.kind === 'callback' && !v.clientId) ||
    typeof v.notes !== 'string' ||
    v.notes.length > 2000
  )
    throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, s, 'write', async (db) => {
    const replay = (
      await db.query<{
        reminder_id: string;
        command: unknown;
        revision: number;
      }>(
        'SELECT reminder_id,command,revision FROM crm_entries.reminder_events WHERE company_id=$1 AND request_id=$2',
        [s.companyId, v.requestId],
      )
    ).rows[0];
    if (replay) {
      if (replay.reminder_id !== id || !isDeepStrictEqual(replay.command, v))
        throw new ConflictException();
      return { revision: replay.revision };
    }
    if (
      v.clientId &&
      !(
        await db.query(
          'SELECT 1 FROM crm_entries.clients WHERE company_id=$1 AND id=$2',
          [s.companyId, v.clientId],
        )
      ).rowCount
    )
      throw new NotFoundException();
    const current = (
      await db.query<{
        client_id: string | null;
        kind: string;
        revision: number;
      }>(
        `SELECT r.client_id,r.kind,coalesce((SELECT max(revision) FROM crm_entries.reminder_events e WHERE (e.company_id,e.reminder_id)=(r.company_id,r.id)),0) AS revision
      FROM crm_entries.reminders r WHERE company_id=$1 AND id=$2`,
        [s.companyId, id],
      )
    ).rows[0];
    if (
      (current?.revision ?? 0) !== v.revision ||
      (current && (current.client_id !== v.clientId || current.kind !== v.kind))
    )
      throw new ConflictException();
    if (v.kind === 'callback' && v.status === 'pending') {
      const pref = (
        await db.query<{ preferences: Preferences }>(
          'SELECT preferences FROM crm_entries.retention_events WHERE company_id=$1 AND client_id=$2 ORDER BY revision DESC LIMIT 1',
          [s.companyId, v.clientId],
        )
      ).rows[0]?.preferences;
      if (
        (
          await db.query(
            `SELECT 1 FROM crm_entries.clients c WHERE company_id=$1 AND id=$2 AND ${callbackPhoneReviewSql}`,
            [s.companyId, v.clientId],
          )
        ).rowCount ||
        !pref ||
        pref.permission !== 'granted' ||
        pref.doNotContact ||
        pref.callsOnly
      )
        throw new ConflictException('Contact permission requires review.');
      const other = (
        await db.query(
          `SELECT 1 FROM crm_entries.reminders r JOIN LATERAL (SELECT status FROM crm_entries.reminder_events e WHERE (e.company_id,e.reminder_id)=(r.company_id,r.id) ORDER BY revision DESC LIMIT 1) e ON true
        WHERE r.company_id=$1 AND r.client_id=$2 AND r.kind='callback' AND r.id<>$3 AND e.status='pending'`,
          [s.companyId, v.clientId, id],
        )
      ).rowCount;
      if (other) throw new ConflictException('A callback already exists.');
    }
    if (!current) {
      if (
        v.kind === 'callback' &&
        (
          await db.query(
            "SELECT 1 FROM crm_entries.reminders WHERE company_id=$1 AND client_id=$2 AND kind='callback'",
            [s.companyId, v.clientId],
          )
        ).rowCount
      )
        throw new ConflictException('Reuse the previous callback.');
      await db.query(
        'INSERT INTO crm_entries.reminders(company_id,id,client_id,kind) VALUES($1,$2,$3,$4)',
        [s.companyId, id, v.clientId, v.kind],
      );
    }
    await db.query(
      `INSERT INTO crm_entries.reminder_events(company_id,reminder_id,revision,request_id,title,due_on,notes,status,command,actor_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,${actor})`,
      [
        s.companyId,
        id,
        Number(v.revision) + 1,
        v.requestId,
        title,
        dueOn,
        v.notes,
        v.status,
        v,
      ],
    );
    if (v.kind === 'task' && v.status === 'complete') {
      await advanceReminderSeries(db, s.companyId, id);
    }
    return { revision: Number(v.revision) + 1 };
  });
}

export function readSeasons(pool: Pool, s: CompanyScope) {
  return withOwnerCompanyTransaction(
    pool,
    s,
    'read',
    async (db) =>
      (
        await db.query<SeasonRow>(
          'SELECT revision,seasons FROM crm_entries.retention_settings WHERE company_id=$1 ORDER BY revision DESC LIMIT 1',
          [s.companyId],
        )
      ).rows[0] ?? { revision: 0, seasons: [] },
  );
}
export function saveSeasons(pool: Pool, s: CompanyScope, body: unknown) {
  const v = input(body, ['seasons']);
  if (!Array.isArray(v.seasons) || v.seasons.length > 50)
    throw new BadRequestException();
  const seasons = v.seasons.map((item: Input) => {
    if (!item || typeof item !== 'object') throw new BadRequestException();
    return { name: requireText(item.name, 100), startOn: date(item.startOn) };
  });
  if (new Set(seasons.map((x) => x.name.toLowerCase())).size !== seasons.length)
    throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, s, 'write', async (db) => {
    const prior = (
      await db.query<SeasonRow>(
        'SELECT revision,seasons FROM crm_entries.retention_settings WHERE company_id=$1 AND request_id=$2',
        [s.companyId, v.requestId],
      )
    ).rows[0];
    if (prior) {
      if (
        prior.revision !== Number(v.revision) + 1 ||
        !isDeepStrictEqual(prior.seasons, seasons)
      )
        throw new ConflictException();
      return prior;
    }
    const rev = Number(
      (
        await db.query<{ revision: number }>(
          'SELECT coalesce(max(revision),0) AS revision FROM crm_entries.retention_settings WHERE company_id=$1',
          [s.companyId],
        )
      ).rows[0].revision,
    );
    if (rev !== v.revision) throw new ConflictException();
    return (
      await db.query<SeasonRow>(
        `INSERT INTO crm_entries.retention_settings(company_id,revision,request_id,seasons,actor_id) VALUES($1,$2,$3,$4,${actor}) RETURNING revision,seasons`,
        [s.companyId, rev + 1, v.requestId, JSON.stringify(seasons)],
      )
    ).rows[0];
  });
}
export function previewCustomers(
  pool: Pool,
  s: CompanyScope,
  from: string,
  to: string,
  service: string | null,
  after: string | null,
) {
  date(from);
  date(to);
  if (
    from > to ||
    (after !== null && !clientId.test(after)) ||
    (service !== null && service.length > 100)
  )
    throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, s, 'read', async (db) => {
    const { rows } = await db.query<PreviewRow>(customerPreviewSql, [
      s.companyId,
      from,
      to,
      service,
      after,
    ]);
    return {
      records: rows.slice(0, 100),
      total: rows[0]?.total ?? 0,
      eligible: rows[0]?.eligible ?? 0,
      nextCursor: rows.length > 100 ? rows[99].id : null,
    };
  });
}
export function preferenceHistory(pool: Pool, s: CompanyScope, id: string) {
  return withOwnerCompanyTransaction(pool, s, 'read', async (db) => {
    if (
      !(
        await db.query(
          'SELECT 1 FROM crm_entries.clients WHERE company_id=$1 AND id=$2',
          [s.companyId, id],
        )
      ).rowCount
    )
      throw new NotFoundException();
    return (
      await db.query<{
        revision: number;
        preferences: Preferences;
        reason: string;
        recordedAt: Date;
        actorId: string;
      }>(
        `SELECT e.revision,e.preferences,e.reason,e.recorded_at AS "recordedAt",e.actor_id AS "actorId"
      FROM crm_entries.retention_events e WHERE e.company_id=$1 AND e.client_id=$2 ORDER BY e.revision DESC`,
        [s.companyId, id],
      )
    ).rows;
  });
}

import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient, QueryResult } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import { customerPreviewSql, type PreviewRow } from './postgres-retention';

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const clientPattern = /^[a-f0-9]{64}$/;
const actor =
  "(SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true))";
const outcomes = [
  'interested',
  'book-later',
  'no-answer',
  'skip-season',
  'skip-all',
  'wrong-number',
  'do-not-contact',
  'review',
];
function text(v: unknown, max: number, required = true) {
  if (typeof v !== 'string' || v.trim().length > max || (required && !v.trim()))
    throw new BadRequestException();
  return v.trim();
}
function date(v: unknown) {
  const d = text(v, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(d) ||
    d < '1900-01-01' ||
    !Number.isFinite(Date.parse(d)) ||
    new Date(d).toISOString().slice(0, 10) !== d
  )
    throw new BadRequestException();
  return d;
}
function command(body: unknown, fields: string[]) {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new BadRequestException();
  const v = body as Record<string, unknown>;
  if (
    Object.keys(v).some((k) => !['requestId', ...fields].includes(k)) ||
    typeof v.requestId !== 'string' ||
    !uuid.test(v.requestId)
  )
    throw new BadRequestException();
  return v;
}
interface Round {
  id: string;
  name: string;
  from_on: string;
  to_on: string;
  service: string | null;
  command: unknown;
  retry_days: number;
  max_retries: number;
}
interface Result {
  revision: number;
  outcome: string;
  note: string;
  nextOn: string | null;
  command: unknown;
  client_id: string;
  round_id: string;
}
export async function blockedClients(
  db: PoolClient,
  s: CompanyScope,
  round: {
    id: string;
    name: string;
    from_on: string;
    to_on: string;
    service: string | null;
  },
) {
  const rows = await db.query<{ client_id: string }>(
    `
    SELECT DISTINCT m.client_id FROM crm_entries.callback_members m
    JOIN crm_entries.callback_rounds r ON (r.company_id,r.id)=(m.company_id,m.round_id)
    LEFT JOIN LATERAL (SELECT outcome FROM crm_entries.callback_outcomes e
      WHERE (e.company_id,e.round_id,e.client_id)=(m.company_id,m.round_id,m.client_id)
      ORDER BY revision DESC LIMIT 1) e ON true
    WHERE m.company_id=$1 AND r.id<>$2 AND (
      (lower(r.name)=lower($3) AND (e.outcome='skip-all' OR
      (r.service IS NOT DISTINCT FROM $4 AND e.outcome IN ('skip-season','wrong-number','review','interested','booked'))))
      OR ((r.service IS NULL OR $4::text IS NULL OR lower(r.service)=lower($4))
          AND (e.outcome IN ('interested','booked') OR (r.from_on<=$6 AND r.to_on>=$5 AND e.outcome IS NULL)))
    )`,
    [
      s.companyId,
      round.id,
      round.name,
      round.service,
      round.from_on,
      round.to_on,
    ],
  );
  return new Set(rows.rows.map((r) => r.client_id));
}
export async function candidates(
  db: PoolClient,
  s: CompanyScope,
  from: string,
  to: string,
  service: string | null,
) {
  const rows: PreviewRow[] = [];
  let cursor: string | null = null;
  do {
    const page: QueryResult<PreviewRow> = await db.query<PreviewRow>(
      customerPreviewSql,
      [s.companyId, from, to, service, cursor],
    );
    rows.push(...page.rows.slice(0, 100));
    cursor = page.rows.length > 100 ? page.rows[99].id : null;
  } while (cursor);
  return rows;
}
export function startRound(
  pool: Pool,
  s: CompanyScope,
  id: string,
  body: unknown,
) {
  if (!uuid.test(id)) throw new BadRequestException();
  const v = command(body, [
    'name',
    'from',
    'to',
    'service',
    'retryDays',
    'maxRetries',
  ]);
  const retryDays = v.retryDays ?? 3,
    maxRetries = v.maxRetries ?? 3;
  if (
    !Number.isInteger(retryDays) ||
    Number(retryDays) < 1 ||
    Number(retryDays) > 90 ||
    !Number.isInteger(maxRetries) ||
    Number(maxRetries) < 0 ||
    Number(maxRetries) > 20
  )
    throw new BadRequestException();
  const name = text(v.name, 100),
    from = date(v.from),
    to = date(v.to);
  const service = v.service === null ? null : text(v.service, 100);
  if (from > to) throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, s, 'write', async (db) => {
    const prior = (
      await db.query<Round>(
        'SELECT * FROM crm_entries.callback_rounds WHERE company_id=$1 AND request_id=$2',
        [s.companyId, v.requestId],
      )
    ).rows[0];
    if (prior) {
      if (prior.id !== id || !isDeepStrictEqual(prior.command, v))
        throw new ConflictException();
      return { id };
    }
    const matches = await candidates(db, s, from, to, service);
    await db.query(
      `INSERT INTO crm_entries.callback_rounds(company_id,id,name,from_on,to_on,service,request_id,command,retry_days,max_retries,actor_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,${actor})`,
      [
        s.companyId,
        id,
        name,
        from,
        to,
        service,
        v.requestId,
        v,
        retryDays,
        maxRetries,
      ],
    );
    const blocked = await blockedClients(db, s, {
      id,
      name,
      from_on: from,
      to_on: to,
      service,
    });
    const eligible = matches
      .filter((r) => r.reason === 'eligible' && !blocked.has(r.id))
      .map((r) => r.id);
    await db.query(
      `INSERT INTO crm_entries.callback_members(company_id,round_id,client_id)
      SELECT $1,$2,unnest($3::text[])`,
      [s.companyId, id, eligible],
    );
    return { id };
  });
}
export function listRounds(pool: Pool, s: CompanyScope) {
  return withOwnerCompanyTransaction(
    pool,
    s,
    'read',
    async (db) =>
      (
        await db.query<{
          id: string;
          name: string;
          total: number;
          remaining: number;
        }>(
          `
    SELECT r.id,r.name,count(m.client_id)::int AS total,
      count(m.client_id) FILTER(WHERE e.revision IS NULL OR e.outcome IN ('no-answer','review'))::int AS remaining
    FROM crm_entries.callback_rounds r LEFT JOIN crm_entries.callback_members m ON (m.company_id,m.round_id)=(r.company_id,r.id)
    LEFT JOIN LATERAL (SELECT revision,outcome FROM crm_entries.callback_outcomes e WHERE (e.company_id,e.round_id,e.client_id)=(m.company_id,m.round_id,m.client_id) ORDER BY revision DESC LIMIT 1) e ON true
    WHERE r.company_id=$1 GROUP BY r.company_id,r.id,r.name ORDER BY r.created_at DESC`,
          [s.companyId],
        )
      ).rows,
  );
}
export async function ownedCallbacks(
  db: PoolClient,
  s: CompanyScope,
  roundId: string,
) {
  return (
    await db.query<{
      client_id: string;
      id: string;
      revision: number;
      status: string;
      due: boolean;
      dueOn: string;
    }>(
      // A snooze edits the reminder, not the call outcome. Keep its round until
      // completion, even if the same reminder is later reused for another call.
      `SELECT r.client_id,r.id,e.revision,e.status,e.due_on::text AS "dueOn",
        e.due_on<=timezone(coalesce((SELECT time_zone FROM crm_entries.inactivity_settings WHERE company_id=$1 ORDER BY revision DESC LIMIT 1),'UTC'),statement_timestamp())::date AS due
      FROM crm_entries.reminders r
      JOIN LATERAL (SELECT * FROM crm_entries.reminder_events e WHERE (e.company_id,e.reminder_id)=(r.company_id,r.id) ORDER BY revision DESC LIMIT 1) e ON true
      JOIN LATERAL (
        SELECT o.round_id,x.status FROM crm_entries.reminder_events x
        LEFT JOIN crm_entries.callback_outcomes o ON o.company_id=x.company_id AND o.request_id=x.request_id AND o.client_id=r.client_id
        WHERE (x.company_id,x.reminder_id)=(r.company_id,r.id) AND (x.status='complete' OR o.round_id IS NOT NULL)
        ORDER BY x.revision DESC LIMIT 1
      ) origin ON origin.round_id=$2 AND origin.status='pending'
      WHERE r.company_id=$1 AND r.kind='callback'`,
      [s.companyId, roundId],
    )
  ).rows;
}
export function readRound(pool: Pool, s: CompanyScope, id: string) {
  if (!uuid.test(id)) throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, s, 'read', async (db) => {
    const round = (
      await db.query<Round>(
        'SELECT *,from_on::text AS from_on,to_on::text AS to_on FROM crm_entries.callback_rounds WHERE company_id=$1 AND id=$2',
        [s.companyId, id],
      )
    ).rows[0];
    if (!round) throw new NotFoundException();
    const live = new Map(
      (await candidates(db, s, round.from_on, round.to_on, round.service)).map(
        (r) => [r.id, r],
      ),
    );
    const owned = new Map(
      (await ownedCallbacks(db, s, id)).map((r) => [r.client_id, r]),
    );
    const blocked = await blockedClients(db, s, round);
    const members = (
      await db.query<{
        client_id: string;
        revision: number | null;
        outcome: string | null;
        note: string | null;
        nextOn: string | null;
        work: { opportunityId: string; state: string } | null;
        history: {
          revision: number;
          outcome: string;
          note: string;
          recordedAt: string;
          actorId: string;
        }[];
      }>(
        `
      SELECT m.client_id,e.revision,e.outcome,e.note,e.next_on::text AS "nextOn",
        CASE WHEN w.opportunity_id IS NULL THEN NULL ELSE jsonb_build_object('opportunityId',w.opportunity_id,'state',
          CASE WHEN j.execution->>'status'='completed' THEN 'completed' WHEN j.calendar IS NOT NULL THEN 'booked' WHEN w.booked OR j.calendar_revision>0 THEN 'review' ELSE 'follow-up' END) END AS work,
        coalesce(h.history,'[]'::jsonb) AS history FROM crm_entries.callback_members m
      LEFT JOIN crm_entries.callback_work w ON (w.company_id,w.round_id,w.client_id)=(m.company_id,m.round_id,m.client_id)
      LEFT JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(w.company_id,w.opportunity_id)
      LEFT JOIN LATERAL(SELECT * FROM crm_entries.callback_outcomes e WHERE (e.company_id,e.round_id,e.client_id)=(m.company_id,m.round_id,m.client_id) ORDER BY revision DESC LIMIT 1) e ON true
      LEFT JOIN LATERAL(SELECT jsonb_agg(jsonb_build_object('revision',x.revision,'outcome',x.outcome,'note',x.note,'recordedAt',x.recorded_at,'actorId',x.actor_id) ORDER BY x.revision DESC) AS history
        FROM (SELECT * FROM crm_entries.callback_outcomes h WHERE (h.company_id,h.round_id,h.client_id)=(m.company_id,m.round_id,m.client_id) ORDER BY revision DESC LIMIT 50) x) h ON true
      WHERE m.company_id=$1 AND m.round_id=$2 ORDER BY m.client_id`,
        [s.companyId, id],
      )
    ).rows;
    return {
      id,
      name: round.name,
      service: round.service,
      retryDays: round.retry_days,
      maxRetries: round.max_retries,
      members: members.map((m) => ({
        ...m,
        nextOn:
          owned.get(m.client_id)?.status === 'pending'
            ? owned.get(m.client_id)?.dueOn
            : m.nextOn,
        name: live.get(m.client_id)?.name ?? 'Unavailable',
        completed: live.get(m.client_id)?.completed ?? null,
        reason: blocked.has(m.client_id)
          ? 'review'
          : live.get(m.client_id)?.reason === 'callback pending' &&
              owned.get(m.client_id)?.status === 'pending' &&
              owned.get(m.client_id)?.due
            ? 'eligible'
            : (live.get(m.client_id)?.reason ?? 'review'),
      })),
    };
  });
}
export function recordOutcome(
  pool: Pool,
  s: CompanyScope,
  roundId: string,
  clientId: string,
  body: unknown,
) {
  if (!uuid.test(roundId) || !clientPattern.test(clientId))
    throw new BadRequestException();
  const v = command(body, [
    'revision',
    'outcome',
    'note',
    'nextOn',
    'advance',
    'confirmed',
  ]);
  if (
    typeof v.advance !== 'boolean' ||
    typeof v.confirmed !== 'boolean' ||
    (v.outcome === 'do-not-contact' && !v.confirmed) ||
    !Number.isSafeInteger(v.revision) ||
    Number(v.revision) < 0 ||
    Number(v.revision) > 2147483646 ||
    !outcomes.includes(String(v.outcome))
  )
    throw new BadRequestException();
  const note = text(v.note, 1000),
    next = v.nextOn === null ? null : date(v.nextOn);
  if (v.outcome === 'book-later' && !next) throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, s, 'write', async (db) => {
    const prior = (
      await db.query<Result>(
        'SELECT *,next_on::text AS "nextOn" FROM crm_entries.callback_outcomes WHERE company_id=$1 AND request_id=$2',
        [s.companyId, v.requestId],
      )
    ).rows[0];
    if (prior) {
      if (
        prior.round_id !== roundId ||
        prior.client_id !== clientId ||
        !isDeepStrictEqual(prior.command, v)
      )
        throw new ConflictException();
      return { revision: prior.revision };
    }
    const round = (
      await db.query<Round>(
        'SELECT *,from_on::text AS from_on,to_on::text AS to_on FROM crm_entries.callback_rounds WHERE company_id=$1 AND id=$2',
        [s.companyId, roundId],
      )
    ).rows[0];
    if (
      !round ||
      !(
        await db.query(
          'SELECT 1 FROM crm_entries.callback_members WHERE company_id=$1 AND round_id=$2 AND client_id=$3',
          [s.companyId, roundId, clientId],
        )
      ).rowCount
    )
      throw new NotFoundException();
    const latest = (
      await db.query<Result>(
        'SELECT * FROM crm_entries.callback_outcomes WHERE company_id=$1 AND round_id=$2 AND client_id=$3 ORDER BY revision DESC LIMIT 1',
        [s.companyId, roundId, clientId],
      )
    ).rows[0];
    if ((latest?.revision ?? 0) !== v.revision)
      throw new ConflictException('Outcome changed. Refresh.');
    const live = (
      await candidates(db, s, round.from_on, round.to_on, round.service)
    ).find((r) => r.id === clientId);
    const owned = (await ownedCallbacks(db, s, roundId)).find(
      (r) => r.client_id === clientId,
    );
    if (
      v.advance &&
      latest &&
      (!['no-answer', 'book-later'].includes(latest.outcome) || !owned?.due)
    )
      throw new ConflictException('This callback is not due.');
    const permitted =
      live?.reason === 'eligible' ||
      (live?.reason === 'callback pending' &&
        owned?.status === 'pending' &&
        (owned.due || !!latest));
    if (
      (await blockedClients(db, s, round)).has(clientId) &&
      !['review', 'do-not-contact'].includes(String(v.outcome))
    )
      throw new ConflictException('This client is covered by another round.');
    if (!permitted && !['review', 'do-not-contact'].includes(String(v.outcome)))
      throw new ConflictException('Contact requires review.');
    if (v.outcome === 'do-not-contact') {
      const p = (
        await db.query<{
          revision: number;
          preferences: Record<string, unknown>;
        }>(
          'SELECT revision,preferences FROM crm_entries.retention_events WHERE company_id=$1 AND client_id=$2 ORDER BY revision DESC LIMIT 1',
          [s.companyId, clientId],
        )
      ).rows[0];
      const prefs = {
        permission: 'unknown',
        callsOnly: false,
        emailOptOut: false,
        smsOptOut: false,
        ...p?.preferences,
        doNotContact: true,
      };
      await db.query(
        `INSERT INTO crm_entries.retention_events(company_id,client_id,revision,request_id,preferences,reason,actor_id) VALUES($1,$2,$3,$4,$5,$6,${actor})`,
        [
          s.companyId,
          clientId,
          (p?.revision ?? 0) + 1,
          v.requestId,
          prefs,
          note,
        ],
      );
    }
    const attempts = Number(
      (
        await db.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM crm_entries.callback_outcomes WHERE company_id=$1 AND round_id=$2 AND client_id=$3 AND outcome='no-answer' AND (revision=1 OR command->>'advance'='true')",
          [s.companyId, roundId, clientId],
        )
      ).rows[0].n,
    );
    const effective =
      v.outcome === 'no-answer' &&
      attempts >= round.max_retries &&
      v.advance &&
      (!!latest || round.max_retries === 0)
        ? 'review'
        : v.outcome;
    if (effective === 'book-later' || effective === 'no-answer') {
      if (!next) throw new BadRequestException('Provide a retry date.');
      const existing = (
        await db.query<{ id: string; revision: number; status: string }>(
          `SELECT r.id,e.revision,e.status FROM crm_entries.reminders r
          JOIN LATERAL (SELECT revision,status FROM crm_entries.reminder_events e WHERE (e.company_id,e.reminder_id)=(r.company_id,r.id) ORDER BY revision DESC LIMIT 1) e ON true
          WHERE r.company_id=$1 AND r.client_id=$2 AND r.kind='callback'`,
          [s.companyId, clientId],
        )
      ).rows[0];
      if (existing?.status === 'pending' && !owned)
        throw new ConflictException('A different callback already exists.');
      const rid = existing?.id ?? (v.requestId as string);
      if (!existing)
        await db.query(
          "INSERT INTO crm_entries.reminders(company_id,id,client_id,kind) VALUES($1,$2,$3,'callback')",
          [s.companyId, rid, clientId],
        );
      await db.query(
        `INSERT INTO crm_entries.reminder_events(company_id,reminder_id,revision,request_id,title,due_on,notes,status,command,actor_id)
        VALUES($1,$2,$3,$4,'Seasonal callback',$5,$6,'pending',$7,${actor})`,
        [
          s.companyId,
          rid,
          (existing?.revision ?? 0) + 1,
          v.requestId,
          next,
          note,
          v,
        ],
      );
    }
    if (
      owned?.status === 'pending' &&
      effective !== 'book-later' &&
      effective !== 'no-answer'
    ) {
      await db.query(
        `INSERT INTO crm_entries.reminder_events(company_id,reminder_id,revision,request_id,title,due_on,notes,status,command,actor_id) SELECT company_id,reminder_id,revision+1,$3,title,due_on,$4,'complete',$5,${actor} FROM crm_entries.reminder_events WHERE company_id=$1 AND reminder_id=$2 AND revision=$6`,
        [s.companyId, owned.id, v.requestId, note, v, owned.revision],
      );
    }
    await db.query(
      `INSERT INTO crm_entries.callback_outcomes(company_id,round_id,client_id,revision,request_id,outcome,note,next_on,command,actor_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,${actor})`,
      [
        s.companyId,
        roundId,
        clientId,
        Number(v.revision) + 1,
        v.requestId,
        effective,
        note,
        effective === 'review' ? null : next,
        v,
      ],
    );
    return { revision: Number(v.revision) + 1 };
  });
}

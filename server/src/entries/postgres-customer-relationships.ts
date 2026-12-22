import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';

const kinds = [
  'set-referrer',
  'clear-referrer',
  'create-household',
  'join-household',
  'leave-household',
] as const;
type Kind = (typeof kinds)[number];
interface Command {
  requestId: string;
  revision: number;
  kind: Kind;
  targetId: string | null;
  note: string;
}
export interface ClientRef {
  id: string;
  name: string;
  address: string;
}
export interface Value {
  referrerId?: string | null;
  householdId?: string | null;
}
export interface EventRow {
  revision: number;
  kind: Kind;
  clientId: string;
  clientName: string;
  targetId: string | null;
  previous: Value;
  next: Value;
  note: string;
  actorId: string;
  recordedAt: Date;
}
const clientPattern = /^[a-f0-9]{64}$/;
export function parseRelationshipCommand(body: unknown): Command {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new BadRequestException();
  const v = body as Record<string, unknown>;
  if (
    Object.keys(v).some(
      (k) => !['requestId', 'revision', 'kind', 'targetId', 'note'].includes(k),
    ) ||
    typeof v.requestId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      v.requestId,
    ) ||
    !Number.isSafeInteger(v.revision) ||
    (v.revision as number) < 0 ||
    (v.revision as number) > 2147483646 ||
    typeof v.kind !== 'string' ||
    !kinds.includes(v.kind as Kind)
  )
    throw new BadRequestException('Invalid relationship change.');
  const kind = v.kind as Kind;
  const needsTarget = kind === 'set-referrer' || kind === 'join-household';
  if (
    needsTarget
      ? typeof v.targetId !== 'string' || !clientPattern.test(v.targetId)
      : v.targetId !== undefined && v.targetId !== null
  )
    throw new BadRequestException('Invalid target client.');
  const note =
    v.note === undefined
      ? ''
      : typeof v.note === 'string'
        ? v.note.trim()
        : null;
  if (note === null || note.length > 1000)
    throw new BadRequestException('Note is too long.');
  return {
    requestId: v.requestId,
    revision: v.revision as number,
    kind,
    targetId: needsTarget ? (v.targetId as string) : null,
    note,
  };
}

async function clientRef(
  db: PoolClient,
  company: string,
  id: string,
): Promise<ClientRef> {
  const row = (
    await db.query<ClientRef>(
      `SELECT id, concat_ws(' ',contact->>'firstName',contact->>'lastName') AS name,
      coalesce(contact->>'address','') AS address FROM crm_entries.clients WHERE company_id=$1 AND id=$2`,
      [company, id],
    )
  ).rows[0];
  if (!row) throw new NotFoundException('Client not found.');
  return row;
}
async function revision(db: PoolClient, company: string) {
  return (
    await db.query<{ revision: number }>(
      'SELECT coalesce(max(revision),0)::int AS revision FROM crm_entries.relationship_events WHERE company_id=$1',
      [company],
    )
  ).rows[0].revision;
}
export function readRelationships(
  pool: Pool,
  scope: CompanyScope,
  id: string,
  before: number | null,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (db) => {
    const company = scope.companyId;
    const client = await clientRef(db, company, id);
    const ref = (
      await db.query<{ id: string }>(
        'SELECT referrer_id AS id FROM crm_entries.client_referrals WHERE company_id=$1 AND client_id=$2',
        [company, id],
      )
    ).rows[0];
    const household = (
      await db.query<{ id: string }>(
        'SELECT household_id AS id FROM crm_entries.household_members WHERE company_id=$1 AND client_id=$2',
        [company, id],
      )
    ).rows[0];
    const referred = (
      await db.query<{ id: string }>(
        'SELECT client_id AS id FROM crm_entries.client_referrals WHERE company_id=$1 AND referrer_id=$2 ORDER BY client_id',
        [company, id],
      )
    ).rows;
    const members = household
      ? (
          await db.query<{ id: string }>(
            'SELECT client_id AS id FROM crm_entries.household_members WHERE company_id=$1 AND household_id=$2 AND client_id<>$3 ORDER BY client_id',
            [company, household.id, id],
          )
        ).rows
      : [];
    const events = (
      await db.query<EventRow>(
        `SELECT revision,kind,client_id AS "clientId",target_id AS "targetId",previous_value AS previous,
         next_value AS next,command->>'note' AS note,actor_id AS "actorId",recorded_at AS "recordedAt",
         (SELECT concat_ws(' ',c.contact->>'firstName',c.contact->>'lastName') FROM crm_entries.clients c
          WHERE c.company_id=$1 AND c.id=relationship_events.client_id) AS "clientName"
       FROM crm_entries.relationship_events WHERE company_id=$1
       AND (client_id=$2 OR target_id=$2 OR previous_value->>'referrerId'=$2 OR
         ($4::text IS NOT NULL AND (previous_value->>'householdId'=$4 OR next_value->>'householdId'=$4)))
       AND ($3::int IS NULL OR revision<$3) ORDER BY revision DESC LIMIT 101`,
        [company, id, before, household?.id ?? null],
      )
    ).rows;
    const ids = [
      ...members.map((m) => m.id),
      ...referred.map((m) => m.id),
      ...(ref ? [ref.id] : []),
    ];
    const related = (
      await db.query<ClientRef>(
        `SELECT id, concat_ws(' ',contact->>'firstName',contact->>'lastName') AS name, coalesce(contact->>'address','') AS address FROM crm_entries.clients WHERE company_id=$1 AND id=ANY($2::text[])`,
        [company, ids],
      )
    ).rows;
    const byId = new Map(related.map((row) => [row.id, row]));
    return {
      client,
      revision: await revision(db, company),
      referrer: ref ? (byId.get(ref.id) ?? null) : null,
      householdId: household?.id ?? null,
      members: members.flatMap((m) =>
        byId.has(m.id) ? [byId.get(m.id)!] : [],
      ),
      referred: referred.flatMap((m) =>
        byId.has(m.id) ? [byId.get(m.id)!] : [],
      ),
      history: events.slice(0, 100),
      nextBefore: events.length > 100 ? events[99].revision : null,
    };
  });
}

export function changeRelationships(
  pool: Pool,
  scope: CompanyScope,
  id: string,
  cmd: Command,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (db) => {
    const company = scope.companyId;
    const replay = (
      await db.query<{ client_id: string; command: Command; revision: number }>(
        'SELECT client_id,command,revision FROM crm_entries.relationship_events WHERE company_id=$1 AND request_id=$2',
        [company, cmd.requestId],
      )
    ).rows[0];
    if (replay) {
      if (replay.client_id !== id || !isDeepStrictEqual(replay.command, cmd))
        throw new ConflictException('Request ID already used.');
      return { revision: replay.revision };
    }
    const current = await revision(db, company);
    if (current !== cmd.revision)
      throw new ConflictException(
        'Relationships changed. Reload and try again.',
      );
    await clientRef(db, company, id);
    if (cmd.targetId) {
      if (cmd.targetId === id)
        throw new BadRequestException('Choose a different client.');
      await clientRef(db, company, cmd.targetId);
    }
    const previous: Value = {};
    const next: Value = {};
    if (cmd.kind === 'set-referrer' || cmd.kind === 'clear-referrer') {
      const old =
        (
          await db.query<{ id: string }>(
            'SELECT referrer_id AS id FROM crm_entries.client_referrals WHERE company_id=$1 AND client_id=$2',
            [company, id],
          )
        ).rows[0]?.id ?? null;
      previous.referrerId = old;
      next.referrerId = cmd.kind === 'set-referrer' ? cmd.targetId : null;
      if (previous.referrerId === next.referrerId)
        throw new ConflictException('Referral is unchanged.');
      if (next.referrerId) {
        const cycle = await db.query(
          `WITH RECURSIVE chain(id) AS (
            SELECT $2::text UNION SELECT r.referrer_id FROM crm_entries.client_referrals r
            JOIN chain c ON r.client_id=c.id WHERE r.company_id=$1
          ) SELECT 1 FROM chain WHERE id=$3`,
          [company, next.referrerId, id],
        );
        if (cycle.rowCount)
          throw new ConflictException('Circular referrals are not allowed.');
      }
      await db.query(
        'DELETE FROM crm_entries.client_referrals WHERE company_id=$1 AND client_id=$2',
        [company, id],
      );
      if (next.referrerId)
        await db.query(
          'INSERT INTO crm_entries.client_referrals(company_id,client_id,referrer_id) VALUES($1,$2,$3)',
          [company, id, next.referrerId],
        );
    } else {
      const old =
        (
          await db.query<{ id: string }>(
            'SELECT household_id AS id FROM crm_entries.household_members WHERE company_id=$1 AND client_id=$2',
            [company, id],
          )
        ).rows[0]?.id ?? null;
      previous.householdId = old;
      let group: string | null = null;
      if (cmd.kind === 'create-household') {
        group = cmd.requestId;
        await db.query(
          'INSERT INTO crm_entries.households(company_id,id) VALUES($1,$2)',
          [company, group],
        );
      } else if (cmd.kind === 'join-household') {
        group =
          (
            await db.query<{ id: string }>(
              'SELECT household_id AS id FROM crm_entries.household_members WHERE company_id=$1 AND client_id=$2',
              [company, cmd.targetId],
            )
          ).rows[0]?.id ?? null;
        if (!group)
          throw new ConflictException('The selected client has no household.');
      }
      if (old === group) throw new ConflictException('Household is unchanged.');
      next.householdId = group;
      await db.query(
        'DELETE FROM crm_entries.household_members WHERE company_id=$1 AND client_id=$2',
        [company, id],
      );
      if (group)
        await db.query(
          'INSERT INTO crm_entries.household_members(company_id,client_id,household_id) VALUES($1,$2,$3)',
          [company, id, group],
        );
    }
    await db.query(
      `INSERT INTO crm_entries.relationship_events
       (company_id,request_id,revision,client_id,target_id,kind,previous_value,next_value,command,actor_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,
        (SELECT user_id FROM crm_access.identities WHERE issuer=$10 AND subject=$11))`,
      [
        company,
        cmd.requestId,
        current + 1,
        id,
        cmd.targetId,
        cmd.kind,
        JSON.stringify(previous),
        JSON.stringify(next),
        cmd,
        scope.issuer,
        scope.subject,
      ],
    );
    return { revision: current + 1 };
  });
}

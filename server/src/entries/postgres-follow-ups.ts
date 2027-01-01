import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import { companyZone } from './postgres-dispatch';

type Kind = 'create' | 'reschedule' | 'complete';
interface Command {
  requestId: string;
  revision: number;
  kind: Kind;
  action: string | null;
  dueOn: string | null;
  notes: string | null;
}
export interface Event {
  revision: number;
  kind: Kind;
  action: string;
  dueOn: string;
  notes: string;
  recordedAt: Date;
}
export interface FollowUpRow {
  id: string;
  salesStatus: string;
  eligible: boolean;
  clientName: string;
  jobType: string;
  revision: number | null;
  kind: Kind | null;
  action: string | null;
  dueOn: string | null;
  notes: string | null;
}
const projection =
  'revision, kind, action, due_on::text AS "dueOn", notes, recorded_at AS "recordedAt"';

export function parseFollowUpCommand(body: unknown): Command {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new BadRequestException();
  const v = body as Record<string, unknown>;
  if (
    Object.keys(v).some(
      (k) =>
        !['requestId', 'revision', 'kind', 'action', 'dueOn', 'notes'].includes(
          k,
        ),
    ) ||
    typeof v.requestId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      v.requestId,
    ) ||
    !Number.isSafeInteger(v.revision) ||
    (v.revision as number) < 0 ||
    (v.revision as number) > 2147483646 ||
    !['create', 'reschedule', 'complete'].includes(String(v.kind))
  )
    throw new BadRequestException('Invalid follow-up command.');
  const kind = v.kind as Kind;
  if (kind === 'complete') {
    if (
      v.action !== undefined ||
      v.dueOn !== undefined ||
      v.notes !== undefined
    )
      throw new BadRequestException();
    return {
      requestId: v.requestId,
      revision: v.revision as number,
      kind,
      action: null,
      dueOn: null,
      notes: null,
    };
  }
  const action = typeof v.action === 'string' ? v.action.trim() : '';
  const dueOn = typeof v.dueOn === 'string' ? v.dueOn : '';
  const notes =
    v.notes === undefined
      ? ''
      : typeof v.notes === 'string'
        ? v.notes.trim()
        : null;
  if (
    !action ||
    action.length > 200 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dueOn) ||
    !Number.isFinite(Date.parse(dueOn)) ||
    new Date(dueOn).toISOString().slice(0, 10) !== dueOn ||
    dueOn < '1900-01-01' ||
    dueOn > '9999-12-31' ||
    notes === null ||
    notes.length > 2000
  ) {
    throw new BadRequestException(
      'Provide an action, valid due date and optional notes.',
    );
  }
  return {
    requestId: v.requestId,
    revision: v.revision as number,
    kind,
    action,
    dueOn,
    notes,
  };
}

export function listFollowUps(
  pool: Pool,
  scope: CompanyScope,
  after: string | null,
  limit: number,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (db) => {
    const { rows } = await db.query<FollowUpRow>(
      `SELECT o.id, o.sales_status AS "salesStatus",
        (o.sales_status='open' OR (o.sales_status='accepted' AND j.calendar IS NULL AND j.execution->>'status' IS DISTINCT FROM 'completed')) AS eligible,
        concat_ws(' ', c.contact->>'firstName',c.contact->>'lastName') AS "clientName",
        coalesce(o.legacy_entry->>'jobType',o.legacy_entry->'form'->>'jobType','') AS "jobType",
        f.revision, f.kind, f.action, f.due_on::text AS "dueOn", f.notes
       FROM crm_entries.opportunities o
       JOIN crm_entries.clients c ON (c.company_id,c.id)=(o.company_id,o.client_id)
       LEFT JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
       LEFT JOIN LATERAL (SELECT * FROM crm_entries.follow_up_events e
         WHERE (e.company_id,e.opportunity_id)=(o.company_id,o.id) ORDER BY revision DESC LIMIT 1) f ON true
       WHERE o.company_id=$1 AND ($2::text IS NULL OR o.id>$2)
         AND ((o.sales_status='open' OR (o.sales_status='accepted' AND j.calendar IS NULL
           AND j.execution->>'status' IS DISTINCT FROM 'completed')) OR f.revision IS NOT NULL)
       ORDER BY o.id LIMIT $3`,
      [scope.companyId, after, limit + 1],
    );
    const {
      rows: [clock],
    } = await db.query<{ today: string; timeZone: string }>(
      `SELECT timezone(zone, statement_timestamp())::date::text AS today,
              zone AS "timeZone" FROM (SELECT ${companyZone} AS zone) AS company`,
      [scope.companyId],
    );
    const records = rows.slice(0, limit);
    return {
      ...clock,
      records,
      nextCursor: rows.length > limit ? (records.at(-1)?.id ?? null) : null,
    };
  });
}

export function readFollowUpHistory(
  pool: Pool,
  scope: CompanyScope,
  id: string,
  before: number | null,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (db) => {
    if (
      !(
        await db.query(
          'SELECT 1 FROM crm_entries.opportunities WHERE company_id=$1 AND id=$2',
          [scope.companyId, id],
        )
      ).rowCount
    )
      throw new NotFoundException();
    const { rows } = await db.query<Event>(
      'SELECT ' +
        projection +
        ' FROM crm_entries.follow_up_events WHERE company_id=$1 AND opportunity_id=$2 AND ($3::int IS NULL OR revision<$3) ORDER BY revision DESC LIMIT 101',
      [scope.companyId, id, before],
    );
    return {
      records: rows.slice(0, 100),
      nextBefore: rows.length > 100 ? rows[99].revision : null,
    };
  });
}

export function writeFollowUp(
  pool: Pool,
  scope: CompanyScope,
  id: string,
  command: Command,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (db) => {
    const replay = await db.query<
      Event & { opportunity_id: string; command: Command }
    >(
      'SELECT ' +
        projection +
        ', opportunity_id, command FROM crm_entries.follow_up_events WHERE company_id=$1 AND request_id=$2',
      [scope.companyId, command.requestId],
    );
    if (replay.rows[0]) {
      const previous = replay.rows[0];
      if (
        previous.opportunity_id !== id ||
        !isDeepStrictEqual(previous.command, command)
      )
        throw new ConflictException(
          'Request ID was already used for another change.',
        );
      return {
        revision: previous.revision,
        kind: previous.kind,
        action: previous.action,
        dueOn: previous.dueOn,
        notes: previous.notes,
        recordedAt: previous.recordedAt,
      };
    }
    const opportunity = await db.query<{ eligible: boolean }>(
      `SELECT (o.sales_status='open' OR (o.sales_status='accepted' AND j.calendar IS NULL
          AND j.execution->>'status' IS DISTINCT FROM 'completed')) AS eligible
       FROM crm_entries.opportunities o LEFT JOIN crm_entries.jobs j
         ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
       WHERE o.company_id=$1 AND o.id=$2`,
      [scope.companyId, id],
    );
    if (!opportunity.rows[0]) throw new NotFoundException();
    const latest = (
      await db.query<Event>(
        'SELECT ' +
          projection +
          ' FROM crm_entries.follow_up_events WHERE company_id=$1 AND opportunity_id=$2 ORDER BY revision DESC LIMIT 1',
        [scope.companyId, id],
      )
    ).rows[0];
    if ((latest?.revision ?? 0) !== command.revision)
      throw new ConflictException('Follow-up changed. Refresh and try again.');
    const active = !!latest && latest.kind !== 'complete';
    if (
      (command.kind === 'create' && active) ||
      (command.kind !== 'create' && !active) ||
      (command.kind !== 'complete' && !opportunity.rows[0].eligible)
    )
      throw new ConflictException(
        'This follow-up cannot be changed in its current state.',
      );
    const action = command.kind === 'complete' ? latest.action : command.action;
    const dueOn = command.kind === 'complete' ? latest.dueOn : command.dueOn;
    const notes = command.kind === 'complete' ? latest.notes : command.notes;
    const result = await db.query<Event>(
      `INSERT INTO crm_entries.follow_up_events
       (company_id,opportunity_id,request_id,revision,kind,action,due_on,notes,command,actor_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,
         (SELECT user_id FROM crm_access.identities WHERE issuer=$10 AND subject=$11))
       RETURNING ${projection}`,
      [
        scope.companyId,
        id,
        command.requestId,
        command.revision + 1,
        command.kind,
        action,
        dueOn,
        notes,
        command,
        scope.issuer,
        scope.subject,
      ],
    );
    return result.rows[0];
  });
}

import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import { candidates } from './postgres-callback-rounds';

const actor =
  "(SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true))";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type Frequency = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
interface Filter {
  from: string;
  to: string;
  service: string | null;
}
export interface Template {
  title: string;
  notes: string;
  frequency: Frequency;
  interval: number;
  assigneeId: string | null;
  active: boolean;
}
function object(v: unknown, keys: string[]): Record<string, unknown> {
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    Object.keys(v).some((k) => !keys.includes(k))
  )
    throw new BadRequestException();
  return v as Record<string, unknown>;
}
function day(v: unknown): string {
  if (
    typeof v !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    v < '1900-01-01' ||
    v > '2100-12-31' ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString().slice(0, 10) !== v
  )
    throw new BadRequestException();
  return v;
}
function filter(v: unknown): Filter | null {
  if (v === null) return null;
  const f = object(v, ['from', 'to', 'service']),
    from = day(f.from),
    to = day(f.to);
  if (
    from > to ||
    (f.service !== null &&
      (typeof f.service !== 'string' ||
        !f.service.trim() ||
        f.service.length > 100))
  )
    throw new BadRequestException();
  return { from, to, service: f.service };
}
function template(v: unknown): Template {
  const t = object(v, [
    'title',
    'notes',
    'frequency',
    'interval',
    'assigneeId',
    'active',
  ]);
  if (
    typeof t.title !== 'string' ||
    !t.title.trim() ||
    t.title.trim().length > 200 ||
    typeof t.notes !== 'string' ||
    t.notes.length > 2000 ||
    !['none', 'daily', 'weekly', 'monthly', 'yearly'].includes(
      String(t.frequency),
    ) ||
    !Number.isInteger(t.interval) ||
    Number(t.interval) < 1 ||
    Number(t.interval) > 30 ||
    typeof t.active !== 'boolean' ||
    (t.assigneeId !== null &&
      (typeof t.assigneeId !== 'string' || !uuid.test(t.assigneeId)))
  )
    throw new BadRequestException();
  return {
    title: t.title.trim(),
    notes: t.notes,
    frequency: t.frequency as Frequency,
    interval: Number(t.interval),
    assigneeId: t.assigneeId,
    active: t.active,
  };
}
async function assignees(db: PoolClient, company: string) {
  return (
    await db.query<{ id: string }>(
      'SELECT crm_access.reminder_assignees($1) AS id',
      [company],
    )
  ).rows.map((r) => r.id);
}
async function checkAssignee(
  db: PoolClient,
  company: string,
  id: string | null,
) {
  if (id && !(await assignees(db, company)).includes(id))
    throw new ConflictException('Assignee must be an active company owner.');
}
async function selection(db: PoolClient, s: CompanyScope, f: Filter) {
  const rows = await candidates(db, s, f.from, f.to, f.service);
  const ids = rows
    .filter((r) => r.reason === 'eligible')
    .map((r) => r.id)
    .sort();
  if (ids.length > 500)
    throw new BadRequestException('Narrow the filter to 500 eligible clients.');
  const token = createHash('sha256')
    .update(JSON.stringify([s.companyId, f, ids]))
    .digest('hex');
  const clients = rows
    .filter((r) => r.reason === 'eligible')
    .map(({ id, name }) => ({ id, name }));
  return {
    ids,
    clients,
    token,
    total: rows.length,
    excluded: rows.length - ids.length,
  };
}
export function previewReminderSeries(
  pool: Pool,
  s: CompanyScope,
  body: unknown,
) {
  const v = object(body, ['filter']);
  const f = filter(v.filter);
  if (!f) throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, s, 'read', async (db) => {
    const result = await selection(db, s, f);
    const owners = await assignees(db, s.companyId);
    return { ...result, owners };
  });
}
async function insertTask(
  db: PoolClient,
  company: string,
  id: string,
  client: string | null,
  due: string,
  t: Template,
) {
  await db.query(
    "INSERT INTO crm_entries.reminders(company_id,id,client_id,kind) VALUES($1,$2,$3,'task')",
    [company, id, client],
  );
  await db.query(
    `INSERT INTO crm_entries.reminder_events(company_id,reminder_id,revision,request_id,title,due_on,notes,status,command,actor_id)
    VALUES($1,$2,1,$3,$4,$5,$6,'pending',$7,${actor})`,
    [company, id, randomUUID(), t.title, due, t.notes, { series: true }],
  );
}
export function createReminderSeries(
  pool: Pool,
  s: CompanyScope,
  body: unknown,
) {
  const v = object(body, ['requestId', 'filter', 'token', 'dueOn', 'template']);
  if (typeof v.requestId !== 'string' || !uuid.test(v.requestId))
    throw new BadRequestException();
  const f = filter(v.filter),
    due = day(v.dueOn),
    t = template(v.template);
  if (
    !t.active ||
    (f ? typeof v.token !== 'string' : v.token !== null) ||
    (!f && t.frequency === 'none')
  )
    throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, s, 'write', async (db) => {
    const prior = (
      await db.query<{ id: string; command: unknown }>(
        'SELECT id,command FROM crm_entries.reminder_series WHERE company_id=$1 AND request_id=$2',
        [s.companyId, v.requestId],
      )
    ).rows[0];
    if (prior) {
      if (!isDeepStrictEqual(prior.command, v)) throw new ConflictException();
      return { id: prior.id };
    }
    await checkAssignee(db, s.companyId, t.assigneeId);
    const selected = f ? await selection(db, s, f) : null;
    if (selected && (selected.token !== v.token || !selected.ids.length))
      throw new ConflictException('Selection changed. Preview again.');
    const id = v.requestId as string;
    await db.query(
      `INSERT INTO crm_entries.reminder_series(company_id,id,request_id,command,actor_id) VALUES($1,$2,$2,$3,${actor})`,
      [s.companyId, id, v],
    );
    await db.query(
      `INSERT INTO crm_entries.reminder_series_events(company_id,series_id,revision,request_id,template,command,actor_id) VALUES($1,$2,1,$3,$4,$5,${actor})`,
      [s.companyId, id, randomUUID(), t, v],
    );
    for (const client of selected?.ids ?? [null]) {
      const item = randomUUID();
      await insertTask(db, s.companyId, item, client, due, t);
      await db.query(
        'INSERT INTO crm_entries.reminder_series_items(company_id,series_id,member_id,occurrence,reminder_id,due_on,assignee_id) VALUES($1,$2,$3,0,$3,$4,$5)',
        [s.companyId, id, item, due, t.assigneeId],
      );
    }
    return { id };
  });
}
export function listReminderSeries(pool: Pool, s: CompanyScope) {
  return withOwnerCompanyTransaction(pool, s, 'read', async (db) => ({
    owners: await assignees(db, s.companyId),
    series: (
      await db.query<{ id: string; revision: number; template: Template }>(
        `SELECT r.id,e.revision,e.template FROM crm_entries.reminder_series r
      JOIN LATERAL(SELECT revision,template FROM crm_entries.reminder_series_events e WHERE (e.company_id,e.series_id)=(r.company_id,r.id) ORDER BY revision DESC LIMIT 1) e ON true
      WHERE r.company_id=$1 ORDER BY r.created_at DESC`,
        [s.companyId],
      )
    ).rows,
  }));
}
export function updateReminderSeries(
  pool: Pool,
  s: CompanyScope,
  id: string,
  body: unknown,
) {
  if (!uuid.test(id)) throw new BadRequestException();
  const v = object(body, ['requestId', 'revision', 'template']),
    t = template(v.template);
  if (
    typeof v.requestId !== 'string' ||
    !uuid.test(v.requestId) ||
    !Number.isSafeInteger(v.revision) ||
    Number(v.revision) < 1
  )
    throw new BadRequestException();
  return withOwnerCompanyTransaction(pool, s, 'write', async (db) => {
    const prior = (
      await db.query<{ series_id: string; revision: number; command: unknown }>(
        'SELECT series_id,revision,command FROM crm_entries.reminder_series_events WHERE company_id=$1 AND request_id=$2',
        [s.companyId, v.requestId],
      )
    ).rows[0];
    if (prior) {
      if (prior.series_id !== id || !isDeepStrictEqual(prior.command, v))
        throw new ConflictException();
      return { revision: prior.revision };
    }
    const current = (
      await db.query<{ revision: number; template: Template }>(
        'SELECT revision,template FROM crm_entries.reminder_series_events WHERE company_id=$1 AND series_id=$2 ORDER BY revision DESC LIMIT 1',
        [s.companyId, id],
      )
    ).rows[0];
    if (!current) throw new NotFoundException();
    if (current.revision !== v.revision)
      throw new ConflictException('Series changed. Refresh.');
    await checkAssignee(db, s.companyId, t.assigneeId);
    await db.query(
      `INSERT INTO crm_entries.reminder_series_events(company_id,series_id,revision,request_id,template,command,actor_id) VALUES($1,$2,$3,$4,$5,$6,${actor})`,
      [s.companyId, id, current.revision + 1, v.requestId, t, v],
    );
    return { revision: current.revision + 1 };
  });
}
function nextDay(current: string, anchor: string, t: Template) {
  const d = new Date(current + 'T00:00:00Z');
  if (t.frequency === 'daily' || t.frequency === 'weekly')
    d.setUTCDate(
      d.getUTCDate() + t.interval * (t.frequency === 'weekly' ? 7 : 1),
    );
  else {
    const original = new Date(anchor + 'T00:00:00Z');
    d.setUTCDate(1);
    d.setUTCMonth(
      d.getUTCMonth() + t.interval * (t.frequency === 'yearly' ? 12 : 1),
    );
    const last = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
    ).getUTCDate();
    d.setUTCDate(Math.min(original.getUTCDate(), last));
  }
  return d.toISOString().slice(0, 10);
}
export async function advanceReminderSeries(
  db: PoolClient,
  company: string,
  reminder: string,
) {
  const item = (
    await db.query<{
      series_id: string;
      member_id: string;
      occurrence: number;
      due: string;
      anchor: string;
      today: string;
      client_id: string | null;
      template: Template;
    }>(
      `SELECT i.series_id,i.member_id,i.occurrence,i.due_on::text AS due,a.due_on::text AS anchor,CURRENT_DATE::text AS today,r.client_id,e.template
      FROM crm_entries.reminder_series_items i JOIN crm_entries.reminder_series_items a ON (a.company_id,a.series_id,a.member_id,a.occurrence)=(i.company_id,i.series_id,i.member_id,0)
      JOIN crm_entries.reminders r ON (r.company_id,r.id)=(i.company_id,i.reminder_id)
      JOIN LATERAL(SELECT template FROM crm_entries.reminder_series_events e WHERE (e.company_id,e.series_id)=(i.company_id,i.series_id) ORDER BY revision DESC LIMIT 1) e ON true
      WHERE i.company_id=$1 AND i.reminder_id=$2`,
      [company, reminder],
    )
  ).rows[0];
  if (!item || !item.template.active || item.template.frequency === 'none')
    return;
  if (
    (
      await db.query(
        'SELECT 1 FROM crm_entries.reminder_series_items WHERE company_id=$1 AND series_id=$2 AND member_id=$3 AND occurrence=$4',
        [company, item.series_id, item.member_id, item.occurrence + 1],
      )
    ).rowCount
  )
    return;
  let due = nextDay(item.due, item.anchor, item.template);
  while (due <= item.today) due = nextDay(due, item.anchor, item.template);
  if (due > '2100-12-31') return;
  const t = { ...item.template };
  if (t.assigneeId && !(await assignees(db, company)).includes(t.assigneeId))
    t.assigneeId = null;
  const id = randomUUID();
  await insertTask(db, company, id, item.client_id, due, t);
  await db.query(
    'INSERT INTO crm_entries.reminder_series_items(company_id,series_id,member_id,occurrence,reminder_id,due_on,assignee_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [
      company,
      item.series_id,
      item.member_id,
      item.occurrence + 1,
      id,
      due,
      t.assigneeId,
    ],
  );
}

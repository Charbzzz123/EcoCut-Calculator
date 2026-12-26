import { callbackPhoneReviewSql } from './callback-phone';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import { parseLocalBooking } from './dto/parse-local-booking';
import { blockedClients, ownedCallbacks } from './postgres-callback-rounds';
import { createOpportunityInTransaction } from './postgres-opportunity-creation';
import { requireNoCrewWork } from './postgres-job-booking-guards';

const actor =
  "(SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true))";
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function validateIds(round: string, client: string) {
  if (!uuid.test(round) || !/^[a-f0-9]{64}$/.test(client))
    throw new BadRequestException();
}
async function member(
  db: PoolClient,
  company: string,
  round: string,
  client: string,
) {
  const row = (
    await db.query<{
      name: string;
      service: string | null;
      from_on: string;
      to_on: string;
      contact: {
        firstName: string;
        lastName: string;
        address: string;
        phone: string;
        email?: string;
      };
      preferences: {
        permission?: string;
        doNotContact?: boolean;
        callsOnly?: boolean;
      } | null;
      shared: boolean;
      revision: number;
      outcome: string | null;
    }>(
      `SELECT r.name,r.service,r.from_on::text,r.to_on::text,c.contact,p.preferences,
    ${callbackPhoneReviewSql} AS shared,
    coalesce(e.revision,0) AS revision,e.outcome
    FROM crm_entries.callback_members m JOIN crm_entries.callback_rounds r ON (r.company_id,r.id)=(m.company_id,m.round_id)
    JOIN crm_entries.clients c ON (c.company_id,c.id)=(m.company_id,m.client_id)
    LEFT JOIN LATERAL(SELECT preferences FROM crm_entries.retention_events WHERE company_id=c.company_id AND client_id=c.id ORDER BY revision DESC LIMIT 1) p ON true
    LEFT JOIN LATERAL(SELECT revision,outcome FROM crm_entries.callback_outcomes WHERE (company_id,round_id,client_id)=(m.company_id,m.round_id,m.client_id) ORDER BY revision DESC LIMIT 1) e ON true
    WHERE m.company_id=$1 AND m.round_id=$2 AND m.client_id=$3`,
      [company, round, client],
    )
  ).rows[0];
  if (!row) throw new NotFoundException();
  return row;
}
async function matches(
  db: PoolClient,
  company: string,
  client: string,
  service: string,
) {
  return (
    await db.query<{
      id: string;
      status: string;
      address: string;
      createdAt: string;
      calendar: { start: string; end: string } | null;
      revision: string;
      execution: string | null;
    }>(
      `SELECT o.id,o.sales_status AS status,o.created_at AS "createdAt",o.legacy_entry#>>'{form,address}' AS address,j.calendar,j.calendar_revision::text AS revision,j.execution->>'status' AS execution
      FROM crm_entries.opportunities o LEFT JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
      WHERE o.company_id=$1 AND o.client_id=$2 AND lower(trim(o.legacy_entry->'form'->>'jobType'))=lower(trim($3))
      AND (o.sales_status='open' OR (o.sales_status='accepted' AND j.execution->>'status' IS DISTINCT FROM 'completed')) ORDER BY o.created_at DESC`,
      [company, client, service],
    )
  ).rows;
}
function serviceName(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 100)
    throw new BadRequestException();
  return value.trim();
}
export function readCallbackWork(
  pool: Pool,
  scope: CompanyScope,
  round: string,
  client: string,
  service?: string,
) {
  validateIds(round, client);
  return withOwnerCompanyTransaction(pool, scope, 'read', async (db) => {
    const m = await member(db, scope.companyId, round, client);
    const chosen = serviceName(m.service ?? service);
    return {
      service: chosen,
      matches: await matches(db, scope.companyId, client, chosen),
    };
  });
}
export function convertCallbackWork(
  pool: Pool,
  scope: CompanyScope,
  round: string,
  client: string,
  body: unknown,
) {
  validateIds(round, client);
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new BadRequestException();
  const v = body as Record<string, unknown>;
  if (
    Object.keys(v).some(
      (k) =>
        ![
          'requestId',
          'revision',
          'service',
          'opportunityId',
          'expectedBookingRevision',
          'jobValue',
          'booking',
          'note',
          'confirmed',
        ].includes(k),
    ) ||
    typeof v.requestId !== 'string' ||
    !uuid.test(v.requestId) ||
    !Number.isSafeInteger(v.revision) ||
    Number(v.revision) < 0 ||
    Number(v.revision) > 2147483646 ||
    (v.expectedBookingRevision !== undefined &&
      (v.opportunityId === null ||
        typeof v.expectedBookingRevision !== 'string' ||
        !/^\d{1,20}$/.test(v.expectedBookingRevision))) ||
    v.confirmed !== true ||
    typeof v.note !== 'string' ||
    !v.note.trim() ||
    v.note.trim().length > 1000 ||
    (v.opportunityId !== null &&
      (typeof v.opportunityId !== 'string' ||
        !v.opportunityId.length ||
        v.opportunityId.length > 200)) ||
    typeof v.jobValue !== 'string' ||
    v.jobValue.length > 100
  )
    throw new BadRequestException();
  const service = serviceName(v.service);
  const jobValue = v.jobValue.trim();
  const note = v.note.trim();
  const booking = v.booking === null ? null : parseLocalBooking(v.booking);
  return withOwnerCompanyTransaction(pool, scope, 'write', async (db) => {
    const prior = (
      await db.query<{
        round_id: string;
        client_id: string;
        opportunity_id: string;
        command: unknown;
      }>(
        'SELECT * FROM crm_entries.callback_work WHERE company_id=$1 AND request_id=$2',
        [scope.companyId, v.requestId],
      )
    ).rows[0];
    if (prior) {
      if (
        prior.round_id !== round ||
        prior.client_id !== client ||
        !isDeepStrictEqual(prior.command, v)
      )
        throw new ConflictException();
      return { opportunityId: prior.opportunity_id };
    }
    const m = await member(db, scope.companyId, round, client);
    if (
      (m.service && m.service.toLowerCase() !== service.toLowerCase()) ||
      m.revision !== v.revision ||
      (m.outcome &&
        !['interested', 'no-answer', 'book-later'].includes(m.outcome)) ||
      m.preferences?.permission !== 'granted' ||
      m.preferences.doNotContact ||
      m.preferences.callsOnly ||
      m.shared ||
      (
        await blockedClients(db, scope, {
          id: round,
          name: m.name,
          service: m.service,
          from_on: m.from_on,
          to_on: m.to_on,
        })
      ).has(client)
    )
      throw new ConflictException('Contact or round requires review.');
    if (
      (
        await db.query(
          'SELECT 1 FROM crm_entries.callback_work WHERE company_id=$1 AND round_id=$2 AND client_id=$3',
          [scope.companyId, round, client],
        )
      ).rowCount
    )
      throw new ConflictException('Work already linked.');
    const existing = await matches(db, scope.companyId, client, service);
    let id = v.opportunityId as string | null;
    const match = existing.find((o) => o.id === id);
    if (
      id &&
      (!match ||
        (v.expectedBookingRevision !== undefined &&
          (match.revision ?? '0') !== v.expectedBookingRevision))
    )
      throw new ConflictException('Matching work changed.');
    if (!id) {
      if (existing.length)
        throw new ConflictException('Link existing matching work.');
      if (!jobValue) throw new BadRequestException('Provide a job value.');
      const created = await createOpportunityInTransaction(
        db,
        scope.companyId,
        randomUUID(),
        {
          clientId: client,
          entry: {
            variant: booking ? 'customer' : 'warm-lead',
            form: {
              ...m.contact,
              email: m.contact.email,
              jobType: service,
              jobValue,
            },
            hedges: {},
          },
        },
      );
      id = created.id;
    }
    if (booking) {
      const current = (
        await db.query<{
          sales_status: string;
          calendar: { start: string; end: string } | null;
          revision: string;
          execution: string | null;
        }>(
          `SELECT o.sales_status,j.calendar,j.calendar_revision::text AS revision,j.execution->>'status' AS execution
          FROM crm_entries.opportunities o LEFT JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
          WHERE o.company_id=$1 AND o.id=$2`,
          [scope.companyId, id],
        )
      ).rows[0];
      if (current.calendar)
        throw new ConflictException(
          'Already booked. Link without choosing a time.',
        );
      if (
        ['running', 'completed'].includes(current.execution ?? '') ||
        (current.revision && BigInt(current.revision) > 0n)
      )
        throw new ConflictException(
          'Cancelled or active work requires review in booking.',
        );
      await requireNoCrewWork(db, scope.companyId, id);
      if (current.sales_status === 'open') {
        await db.query(
          `UPDATE crm_entries.opportunities SET sales_status='accepted',status_changed_at=statement_timestamp(),accepted_at=statement_timestamp() WHERE company_id=$1 AND id=$2`,
          [scope.companyId, id],
        );
        await db.query(
          'INSERT INTO crm_entries.jobs(company_id,opportunity_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
          [scope.companyId, id],
        );
      }
      const booked = await db.query(
        `UPDATE crm_entries.jobs SET calendar=$3 WHERE company_id=$1 AND opportunity_id=$2 AND calendar IS NULL AND $4::timestamptz>statement_timestamp()`,
        [scope.companyId, id, booking, booking.start],
      );
      if (booked.rowCount !== 1)
        throw new ConflictException('Choose a future time.');
    }
    const booked =
      (
        await db.query<{ booked: boolean }>(
          'SELECT calendar IS NOT NULL AS booked FROM crm_entries.jobs WHERE company_id=$1 AND opportunity_id=$2',
          [scope.companyId, id],
        )
      ).rows[0]?.booked ?? false;
    const reminder = (await ownedCallbacks(db, scope, round)).find(
      (r) => r.client_id === client && r.status === 'pending',
    );
    if (reminder) {
      await db.query(
        `INSERT INTO crm_entries.reminder_events(company_id,reminder_id,revision,request_id,title,due_on,notes,status,command,actor_id)
        SELECT company_id,reminder_id,revision+1,$3,title,due_on,$4,'complete',$5,${actor}
        FROM crm_entries.reminder_events WHERE company_id=$1 AND reminder_id=$2 AND revision=$6`,
        [scope.companyId, reminder.id, v.requestId, note, v, reminder.revision],
      );
    }
    await db.query(
      `INSERT INTO crm_entries.callback_work(company_id,round_id,client_id,opportunity_id,booked,request_id,command,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,${actor})`,
      [scope.companyId, round, client, id, booked, v.requestId, v],
    );
    await db.query(
      `INSERT INTO crm_entries.callback_outcomes(company_id,round_id,client_id,revision,request_id,outcome,note,command,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,${actor})`,
      [
        scope.companyId,
        round,
        client,
        Number(v.revision) + 1,
        v.requestId,
        booked ? 'booked' : 'interested',
        note,
        v,
      ],
    );
    return { opportunityId: id };
  });
}

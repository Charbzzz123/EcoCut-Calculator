import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import {
  resolveRelationshipStatus,
  toClientHistoryEntry,
} from './client-history';
import type { EntryFormDto } from './dto/create-entry.dto';
import type { parseClientContactMatch } from './dto/parse-client-contact';
import type {
  ClientMatchReason,
  ClientMatchResult,
  ClientSummary,
} from './entries.types';
import { entryProjection, toEntry, type EntryRow } from './postgres-entries';

interface ClientRow {
  id: string;
  contact: Pick<
    EntryFormDto,
    'firstName' | 'lastName' | 'address' | 'phone' | 'email'
  >;
  jobs_count: number;
  open_count: number;
  to_schedule_count: number;
  accepted_count: number;
  last_job_date: Date | null;
  next_job_date: Date | null;
  last_calendar_event_id: string | null;
}

interface PageQuery {
  limit: number;
  after: string | null;
}

const jobDate =
  "COALESCE((entry.calendar->>'start')::timestamptz, entry.created_at)";

const clientRollup = `
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS jobs_count,
           (count(*) FILTER (WHERE entry.sales_status = 'open'))::int AS open_count,
           (count(*) FILTER (WHERE entry.sales_status = 'accepted'))::int AS accepted_count,
           (count(*) FILTER (WHERE entry.sales_status = 'accepted'
               AND entry.calendar IS NULL AND entry.execution->>'status' IS DISTINCT FROM 'completed'))::int
             AS to_schedule_count,
           max(${jobDate}) FILTER (WHERE ${jobDate} <= transaction_timestamp()) AS last_job_date,
           min(${jobDate}) FILTER (WHERE ${jobDate} > transaction_timestamp()) AS next_job_date,
           (array_agg(entry.calendar->>'eventId' ORDER BY ${jobDate} DESC, entry.id DESC)
               FILTER (WHERE entry.calendar->>'eventId' IS NOT NULL))[1] AS last_calendar_event_id
    FROM (
      ${entryProjection}
      WHERE opportunity.company_id = client.company_id AND opportunity.client_id = client.id
    ) AS entry
  ) AS totals`;

function toClientSummary(row: ClientRow): ClientSummary {
  const { firstName, lastName, address, phone, email } = row.contact;
  return {
    clientId: row.id,
    firstName,
    lastName,
    fullName: `${firstName} ${lastName}`.trim(),
    address,
    phone,
    email: email || undefined,
    jobsCount: row.jobs_count,
    openOpportunityCount: row.open_count,
    toScheduleCount: row.to_schedule_count,
    acceptedOpportunityCount: row.accepted_count,
    relationshipStatus: resolveRelationshipStatus(
      row.accepted_count,
      row.open_count,
    ),
    lastJobDate: row.last_job_date?.toISOString() ?? null,
    nextJobDate: row.next_job_date?.toISOString() ?? null,
    lastCalendarEventId: row.last_calendar_event_id ?? undefined,
  };
}

export function listPostgresClients(
  pool: Pool,
  scope: CompanyScope,
  page: PageQuery & {
    term: string | null;
    digits: string | null;
    relationship?: 'lead' | 'customer' | 'inactive';
    open?: boolean;
    schedule?: boolean;
    service?: string | null;
  },
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) => {
    const source = `FROM crm_entries.clients AS client
      ${clientRollup}
      WHERE client.company_id=$1
      AND ($2::text IS NULL OR
        strpos(lower(concat_ws(' ',client.contact->>'firstName',client.contact->>'lastName')),lower($2))>0
        OR strpos(lower(client.contact->>'address'),lower($2))>0
        OR strpos(lower(client.contact->>'phone'),lower($2))>0
        OR strpos(lower(client.contact->>'email'),lower($2))>0
        OR ($3::text IS NOT NULL AND (
          strpos(regexp_replace(client.contact->>'phone','[^0-9]','','g'),$3)>0 OR
          strpos(regexp_replace(client.contact->>'email','[^0-9]','','g'),$3)>0)))
      AND ($4::text IS NULL OR CASE WHEN totals.accepted_count>0 THEN 'customer'
        WHEN totals.open_count>0 THEN 'lead' ELSE 'inactive' END=$4)
      AND (NOT $5::boolean OR totals.open_count>0)
      AND (NOT $6::boolean OR totals.to_schedule_count>0)
      AND ($7::text IS NULL OR EXISTS (
        SELECT FROM crm_entries.opportunities o WHERE o.company_id=client.company_id AND o.client_id=client.id
        AND strpos(lower(o.legacy_entry->'form'->>'jobType'),lower($7))>0
      ))`;
    const values = [
      scope.companyId,
      page.term,
      page.digits,
      page.relationship ?? null,
      page.open ?? false,
      page.schedule ?? false,
      page.service ?? null,
    ];
    const total = (
      await client.query<{ n: number }>(
        'SELECT count(*)::int AS n ' + source,
        values,
      )
    ).rows[0].n;
    const { rows } = await client.query<ClientRow>(
      `SELECT client.id,client.contact,totals.* ${source}
      AND ($8::text IS NULL OR client.id>$8) ORDER BY client.id LIMIT $9`,
      [...values, page.after, page.limit + 1],
    );
    return {
      records: rows.slice(0, page.limit).map(toClientSummary),
      total,
      nextCursor: rows.length > page.limit ? rows[page.limit - 1].id : null,
    };
  });
}

export function findPostgresClientMatch(
  pool: Pool,
  scope: CompanyScope,
  input: ReturnType<typeof parseClientContactMatch>,
): Promise<ClientMatchResult | null> {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (db) => {
    const match = await findUnambiguousClientCandidate(
      db,
      scope.companyId,
      input,
    );
    if (!match) return null;
    const client = await readClientSummary(db, scope.companyId, match.id);
    const descriptors: Record<ClientMatchReason, string> = {
      email: client.email ?? '',
      'phone-address': `${client.phone} • ${client.address}`,
      'phone-name': `${client.phone} • ${client.fullName}`,
      'name-address': `${client.fullName} @ ${client.address}`,
    };
    return {
      client,
      matchedBy: match.matched_by,
      descriptor: descriptors[match.matched_by],
    };
  });
}

export async function findUnambiguousClientCandidate(
  db: PoolClient,
  companyId: string,
  input: ReturnType<typeof parseClientContactMatch>,
) {
  const { email, phone, address, name, hasName } = input;
  if (
    !email &&
    !(phone && (name || (!hasName && address))) &&
    !(name && address)
  ) {
    return null;
  }

  const { rows } = await db.query<{
    id: string;
    matched_by: ClientMatchReason;
  }>(
    `WITH contact_fields AS (
         SELECT id,
           lower(btrim(contact->>'email')) = lower($2::text) AS same_email,
           regexp_replace(contact->>'phone', '[^0-9]', '', 'g') = $3::text AS same_phone,
           lower(btrim(contact->>'address')) = lower($4::text) AS same_address,
           lower(btrim(concat_ws(' ', btrim(contact->>'firstName'), btrim(contact->>'lastName'))))
             = lower($5::text) AS same_name
         FROM crm_entries.clients
         WHERE company_id = $1
       ), matches AS (
         SELECT id,
           CASE
             WHEN same_email THEN 'email'
             WHEN same_phone AND same_address AND (NOT $6::boolean OR same_name) THEN 'phone-address'
             WHEN same_phone AND same_name THEN 'phone-name'
             WHEN same_name AND same_address THEN 'name-address'
           END AS matched_by
         FROM contact_fields
       )
       SELECT id, matched_by FROM matches WHERE matched_by IS NOT NULL ORDER BY id LIMIT 2`,
    [companyId, email, phone, address, name, hasName],
  );
  if (rows.length > 1) {
    throw new ConflictException({
      code: 'ambiguous-client-match',
      message:
        'Multiple clients match. Select the correct client from the directory.',
    });
  }
  return rows[0] ?? null;
}

async function readClientSummary(
  client: PoolClient,
  companyId: string,
  clientId: string,
) {
  const { rows } = await client.query<ClientRow>(
    `SELECT client.id, client.contact, totals.*
     FROM crm_entries.clients AS client
     ${clientRollup}
     WHERE client.company_id = $1 AND client.id = $2`,
    [companyId, clientId],
  );
  if (!rows[0]) throw new NotFoundException();
  return toClientSummary(rows[0]);
}

export function readPostgresClientSummary(
  pool: Pool,
  scope: CompanyScope,
  clientId: string,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', (client) =>
    readClientSummary(client, scope.companyId, clientId),
  );
}

export function readPostgresClient(
  pool: Pool,
  scope: CompanyScope,
  clientId: string,
  page: PageQuery,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) => {
    const summary = await readClientSummary(client, scope.companyId, clientId);
    const history = await readClientHistory(
      client,
      scope.companyId,
      clientId,
      page,
    );
    return { ...summary, ...history };
  });
}

async function readClientHistory(
  client: PoolClient,
  companyId: string,
  clientId: string,
  page: PageQuery,
) {
  const clientEntries = `${entryProjection}
    WHERE opportunity.company_id = $1 AND opportunity.client_id = $2`;
  let afterDate: string | null = null;
  if (page.after !== null) {
    const anchor = await client.query<{ job_date: string }>(
      `SELECT (${jobDate})::text AS job_date
       FROM (${clientEntries} AND opportunity.id = $3) AS entry`,
      [companyId, clientId, page.after],
    );
    if (!anchor.rows[0])
      throw new BadRequestException('Invalid history cursor.');
    afterDate = anchor.rows[0].job_date;
  }
  const { rows } = await client.query<EntryRow>(
    `SELECT entry.*
     FROM (${clientEntries}) AS entry
     WHERE $3::timestamptz IS NULL OR (${jobDate}, entry.id) < ($3, $4)
     ORDER BY ${jobDate} DESC, entry.id DESC
     LIMIT $5`,
    [companyId, clientId, afterDate, page.after, page.limit + 1],
  );
  return {
    history: rows
      .slice(0, page.limit)
      .map((row) => toClientHistoryEntry(toEntry(row), row.sales_status)),
    nextCursor: rows.length > page.limit ? rows[page.limit - 1].id : null,
  };
}

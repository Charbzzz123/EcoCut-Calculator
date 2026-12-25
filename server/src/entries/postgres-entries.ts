import { NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import type { SalesStatus } from './dto/create-entry.dto';
import type { StoredEntry } from './entries.types';

export interface EntryRow {
  id: string;
  legacy_entry: StoredEntry;
  created_at: Date;
  sales_status: SalesStatus;
  status_changed_at: Date;
  accepted_at: Date | null;
  calendar: StoredEntry['calendar'] | null;
  calendar_revision: string | null;
  execution: StoredEntry['execution'] | null;
}

export const entryProjection = `
  SELECT opportunity.id, opportunity.legacy_entry, opportunity.created_at,
         opportunity.sales_status, opportunity.status_changed_at,
         opportunity.accepted_at, job.calendar, job.calendar_revision::text, job.execution
  FROM crm_entries.opportunities AS opportunity
  LEFT JOIN crm_entries.jobs AS job
    ON job.company_id = opportunity.company_id
   AND job.opportunity_id = opportunity.id`;

export function toEntry(row: EntryRow): StoredEntry {
  return {
    ...row.legacy_entry,
    id: row.id,
    createdAt: row.created_at.toISOString(),
    salesStatus: row.sales_status,
    salesStatusChangedAt: row.status_changed_at.toISOString(),
    acceptedAt: row.accepted_at?.toISOString() ?? null,
    calendar: row.calendar ?? undefined,
    execution: row.execution ?? undefined,
  };
}

export function listPostgresEntries(
  pool: Pool,
  scope: CompanyScope,
  page: {
    limit: number;
    after: string | null;
    salesStatus: SalesStatus | null;
  },
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) => {
    const { rows } = await client.query<EntryRow>(
      `${entryProjection}
       WHERE opportunity.company_id = $1
         AND ($2::text IS NULL OR opportunity.id > $2)
         AND ($3::text IS NULL OR opportunity.sales_status = $3)
       ORDER BY opportunity.id
       LIMIT $4`,
      [scope.companyId, page.after, page.salesStatus, page.limit + 1],
    );
    const records = rows.slice(0, page.limit).map((row) => ({
      ...toEntry(row),
      calendarRevision: row.calendar ? row.calendar_revision : undefined,
    }));
    return {
      records,
      nextCursor:
        rows.length > page.limit ? (records.at(-1)?.id ?? null) : null,
    };
  });
}

export function readPostgresEntry(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) =>
    toEntry(await findPostgresEntry(client, scope.companyId, entryId)),
  );
}

export async function findPostgresEntry(
  client: PoolClient,
  companyId: string,
  entryId: string,
): Promise<EntryRow> {
  const { rows } = await client.query<EntryRow>(
    `${entryProjection}
     WHERE opportunity.company_id = $1 AND opportunity.id = $2`,
    [companyId, entryId],
  );
  const entry = rows[0];
  if (!entry) throw new NotFoundException();
  return entry;
}

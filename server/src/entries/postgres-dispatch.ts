import type { Pool } from 'pg';
import {
  withOwnerCompanyTransaction,
  type CompanyScope,
} from '../postgres/company-transaction';

// Use the same company day as customer reports, even on a travelling owner's phone.
export const companyZone = `COALESCE((SELECT time_zone FROM crm_entries.inactivity_settings
  WHERE company_id=$1 ORDER BY revision DESC LIMIT 1),'UTC')`;

export function readDispatch(
  pool: Pool,
  scope: CompanyScope,
  clockOnly: boolean,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (db) => {
    const {
      rows: [clock],
    } = await db.query<{ timeZone: string; now: Date }>(
      `SELECT ${companyZone} AS "timeZone", statement_timestamp() AS now`,
      [scope.companyId],
    );
    // Only booked, unfinished work is needed. Never load the full quote or page by random IDs.
    const records = clockOnly
      ? []
      : (
          await db.query<Record<string, unknown>>(
            `SELECT o.id, o.sales_status AS "salesStatus",
       o.legacy_entry->>'displayLabel' AS "displayLabel",
       jsonb_build_object('firstName',o.legacy_entry#>>'{form,firstName}',
         'lastName',o.legacy_entry#>>'{form,lastName}','jobType',o.legacy_entry#>>'{form,jobType}',
         'address',o.legacy_entry#>>'{form,address}') AS form,
       j.calendar, j.calendar_revision::text AS "calendarRevision",
       j.execution->>'status' AS "executionStatus"
       FROM crm_entries.jobs j JOIN crm_entries.opportunities o
         ON (o.company_id,o.id)=(j.company_id,j.opportunity_id)
       WHERE o.company_id=$1 AND o.sales_status='accepted' AND j.calendar IS NOT NULL
         AND j.execution->>'status' IS DISTINCT FROM 'completed'`,
            [scope.companyId],
          )
        ).rows;
    return { ...clock, records, nextCursor: null };
  });
}

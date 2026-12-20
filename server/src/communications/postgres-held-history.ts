import { type Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import { NotFoundException } from '@nestjs/common';

export function readHeldCampaignHistory(
  pool: Pool,
  scope: CompanyScope,
  campaignId: string,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (db) => {
    const held = await db.query(
      'SELECT 1 FROM crm_communications.held_dispatches WHERE company_id=$1 AND campaign_id=$2',
      [scope.companyId, campaignId],
    );
    if (!held.rowCount) throw new NotFoundException('Held campaign not found.');
    // Return operational metadata only. Dispatch payloads can contain recipients.
    const rows = await db.query<{
      kind: string;
      legacy_key: string;
      label: string | null;
    }>(
      `SELECT kind,legacy_key,COALESCE(payload #>> '{record,action}',payload #>> '{record,eventType}') AS label
       FROM crm_communications.records WHERE company_id=$1
       AND kind IN ('campaign_audit','campaign_event')
       AND payload #>> '{record,campaignId}'=$2
       ORDER BY kind,legacy_key LIMIT 101`,
      [scope.companyId, campaignId],
    );
    return {
      campaignId,
      truncated: rows.rows.length > 100,
      history: rows.rows.slice(0, 100).map((r) => ({
        kind: r.kind,
        id: r.legacy_key,
        label: r.label,
      })),
    };
  });
}

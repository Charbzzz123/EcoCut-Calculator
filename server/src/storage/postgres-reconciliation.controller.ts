import {
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import { withOwnerCompanyTransaction } from '../postgres/company-transaction';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';

interface ReconciliationSummary {
  addresses: {
    accounts: number;
    counterRows: number;
    importedAccounts: number;
    importedCounterRows: number;
  };
  entries: {
    clients: number;
    opportunities: number;
    jobs: number;
    importRecorded: boolean;
  };
  crew: {
    roster: number;
    history: number;
    hourEntries: number;
    totalHours: string;
    importRecorded: boolean;
  };
  communications: {
    conversations: number;
    messages: number;
    importedSuppressions: number;
    runtimeSuppressions: number;
    heldDispatches: number;
    importRecorded: boolean;
  };
}

@Controller('storage/postgres/companies/:companyId')
export class PostgresReconciliationController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Get('reconciliation')
  @Header('Cache-Control', 'no-store')
  async summary(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    return withOwnerCompanyTransaction(
      this.pool,
      { ...identity, companyId },
      'read',
      async (db) => {
        const { rows } = await db.query<{ summary: ReconciliationSummary }>(
          `SELECT jsonb_build_object(
            'addresses', jsonb_build_object(
              'accounts', (SELECT count(*) FROM crm_usage.address_accounts WHERE company_id = $1),
              'counterRows', (SELECT count(*) FROM crm_usage.address_monthly WHERE company_id = $1),
              'importedAccounts', (SELECT count(company_id) FROM crm_usage.address_imports WHERE company_id = $1),
              'importedCounterRows', (
                SELECT COALESCE(sum(row_count), 0) FROM crm_usage.address_imports WHERE company_id = $1
              )
            ),
            'entries', jsonb_build_object(
              'clients', (SELECT count(*) FROM crm_entries.clients WHERE company_id = $1),
              'opportunities', (SELECT count(*) FROM crm_entries.opportunities WHERE company_id = $1),
              'jobs', (SELECT count(*) FROM crm_entries.jobs WHERE company_id = $1),
              'importRecorded', EXISTS (SELECT 1 FROM crm_entries.imports WHERE company_id = $1)
            ),
            'crew', (
              SELECT jsonb_build_object(
                'roster', (SELECT count(*) FROM crm_crew.roster WHERE company_id = $1),
                'history', (SELECT count(*) FROM crm_crew.history WHERE company_id = $1),
                'hourEntries', count(*),
                'totalHours', COALESCE(sum(hours), 0)::text,
                'importRecorded', EXISTS (SELECT 1 FROM crm_crew.imports WHERE company_id = $1)
              )
              FROM crm_crew.hours WHERE company_id = $1
            ),
            'communications', (
              SELECT jsonb_build_object(
                'conversations', count(*) FILTER (WHERE kind = 'conversation'),
                'messages', count(*) FILTER (WHERE kind = 'message'),
                'importedSuppressions', count(*) FILTER (WHERE kind = 'suppression'),
                'runtimeSuppressions', (
                  SELECT count(*) FROM crm_communications.runtime_suppressions WHERE company_id = $1
                ),
                'importRecorded', EXISTS (SELECT 1 FROM crm_communications.imports WHERE company_id = $1),
                'heldDispatches', (
                  SELECT count(campaign_id) FROM crm_communications.held_dispatches WHERE company_id = $1
                )
              )
              FROM crm_communications.records
              WHERE company_id = $1 AND kind IN ('conversation', 'message', 'suppression')
            )
          ) AS summary`,
          [companyId],
        );
        return { companyId: companyId.toLowerCase(), ...rows[0].summary };
      },
    );
  }
}

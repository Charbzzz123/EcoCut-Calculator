import {
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import { withOwnerCompanyTransaction } from '../postgres/company-transaction';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { parseUtcMonthQuery } from '../postgres/utc-month-query';

@Controller('addresses/postgres/companies/:companyId')
export class PostgresAddressUsageController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Get('usage')
  async usage(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('month') rawMonth: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();

    const monthKey = parseUtcMonthQuery(rawMonth);
    return withOwnerCompanyTransaction(
      this.pool,
      { ...identity, companyId },
      'read',
      async (db) => {
        const { rows } = await db.query<{
          account_key: string;
          autocomplete_requests: string;
          place_details_requests: string;
        }>(
          `SELECT account.account_key,
                  COALESCE(max(usage.count) FILTER (WHERE usage.metric = 'autocomplete_requests'), 0) AS autocomplete_requests,
                  COALESCE(max(usage.count) FILTER (WHERE usage.metric = 'place_details_requests'), 0) AS place_details_requests
           FROM crm_usage.address_accounts AS account
           LEFT JOIN crm_usage.address_monthly AS usage
             ON usage.company_id = account.company_id AND usage.account_id = account.id
            AND usage.month_key = $2
           WHERE account.company_id = $1 AND account.provider = 'google'
           GROUP BY account.account_key
           ORDER BY account.account_key`,
          [companyId, monthKey],
        );
        return {
          monthKey,
          accounts: rows.map((row) => ({
            accountKey: row.account_key,
            counts: {
              autocompleteRequests: Number(row.autocomplete_requests),
              placeDetailsRequests: Number(row.place_details_requests),
            },
          })),
        };
      },
    );
  }
}

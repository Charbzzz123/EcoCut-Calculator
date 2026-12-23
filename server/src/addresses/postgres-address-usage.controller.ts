import { CompanyOwnerApi } from '../security/api-access';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import { withOwnerCompanyTransaction } from '../postgres/company-transaction';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { parseUtcMonthQuery } from '../postgres/utc-month-query';
import { readAddressUsageCaps } from './address-usage-caps';
import { addressUsageAlerts } from './address-usage-alerts';
import {
  findPostgresAddressAccount,
  reservePostgresAddressRequest,
} from './postgres-addresses.repository';

@CompanyOwnerApi()
@Controller('addresses/postgres/companies/:companyId')
export class PostgresAddressUsageController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Get('usage/alerts')
  @Header('Cache-Control', 'no-store')
  async alerts(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('month') rawMonth: unknown,
  ) {
    const { monthKey, accounts } = await this.usage(
      authorization,
      companyId,
      rawMonth,
    );
    const caps = readAddressUsageCaps();
    return {
      monthKey,
      accounts: accounts.map((account) => ({
        accountKey: account.accountKey,
        alerts: addressUsageAlerts(account.counts, caps),
      })),
    };
  }

  @Post('accounts/:accountKey/reservations')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async reserve(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('accountKey') accountKey: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(accountKey)) {
      throw new BadRequestException(
        'Provide a registered address account key.',
      );
    }
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !('metric' in body)
    ) {
      throw new BadRequestException('Provide only the address usage metric.');
    }
    const { metric } = body;
    if (
      metric !== 'autocomplete_requests' &&
      metric !== 'place_details_requests'
    ) {
      throw new BadRequestException(
        'Provide a supported address usage metric.',
      );
    }

    const caps = readAddressUsageCaps();
    const cap =
      metric === 'autocomplete_requests'
        ? caps.autocompleteRequests
        : caps.placeDetailsRequests;
    return withOwnerCompanyTransaction(
      this.pool,
      { ...identity, companyId },
      'write',
      async (db) => {
        const accountId = await findPostgresAddressAccount(
          db,
          companyId,
          accountKey,
        );
        if (!accountId)
          throw new NotFoundException('Address usage account unavailable.');
        const monthKey = parseUtcMonthQuery(undefined);
        const reserved = await reservePostgresAddressRequest(
          db,
          accountId,
          monthKey,
          metric,
          cap,
        );
        return { monthKey, metric, reserved };
      },
    );
  }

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

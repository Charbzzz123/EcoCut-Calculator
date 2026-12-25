import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier';
import { needsScheduling } from '../entries/postgres-entries';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { withOwnerCompanyTransaction } from '../postgres/company-transaction';
import { CompanyOwnerApi } from '../security/api-access';
import {
  retentionDashboard,
  retentionPage,
  saveInactivitySettings,
} from './dashboard-retention';
import { retentionMetrics } from './retention-metrics';

@CompanyOwnerApi()
@Controller('dashboard/postgres/companies/:companyId')
export class CompanyDashboardController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  async read(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) companyId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(auth);
    if (!this.pool) throw new ServiceUnavailableException();
    return withOwnerCompanyTransaction(
      this.pool,
      { ...identity, companyId },
      'read',
      async (c) => {
        const counts = (
          await c.query<{ open: number; schedule: number; lowStock: number }>(
            `SELECT
        (SELECT count(*)::int FROM crm_entries.opportunities WHERE company_id=$1 AND sales_status='open') AS open,
        (SELECT count(*)::int FROM crm_entries.opportunities opportunity LEFT JOIN crm_entries.jobs job
          ON (job.company_id,job.opportunity_id)=(opportunity.company_id,opportunity.id)
          WHERE opportunity.company_id=$1 AND ${needsScheduling}) AS schedule,
        (SELECT count(*)::int FROM (
          SELECT u.item_id,u.minimum FROM crm_inventory.stock_units u
          JOIN crm_inventory.items i ON (i.company_id,i.id)=(u.company_id,u.item_id)
          LEFT JOIN crm_inventory.stock_movements m ON (m.company_id,m.item_id)=(u.company_id,u.item_id)
          WHERE u.company_id=$1 AND i.status='active' GROUP BY u.item_id,u.minimum
          HAVING coalesce(sum(m.delta),0)<=u.minimum
        ) low) AS "lowStock"`,
            [companyId],
          )
        ).rows[0];
        return { ...counts, retention: await retentionDashboard(c, companyId) };
      },
    );
  }
  @Get('retention/metrics')
  @Header('Cache-Control', 'no-store')
  async metrics(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Query('priorFrom') priorFrom: string,
    @Query('priorTo') priorTo: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('service') service?: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(auth);
    if (!this.pool) throw new ServiceUnavailableException();
    return retentionMetrics(
      this.pool,
      { ...identity, companyId },
      { priorFrom, priorTo, from, to, service },
    );
  }
  @Get('retention')
  @Header('Cache-Control', 'no-store')
  async retention(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Query('kind') kind: string,
    @Query('after') after?: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(auth);
    if (!this.pool) throw new ServiceUnavailableException();
    return retentionPage(this.pool, { ...identity, companyId }, kind, after);
  }
  @Post('retention/settings')
  @HttpCode(200)
  async settings(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(auth);
    if (!this.pool) throw new ServiceUnavailableException();
    return saveInactivitySettings(this.pool, { ...identity, companyId }, body);
  }
}

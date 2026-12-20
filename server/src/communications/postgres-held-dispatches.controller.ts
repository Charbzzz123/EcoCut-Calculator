import { CompanyOwnerApi } from '../security/api-access';
import { readHeldCampaignHistory } from './postgres-held-history';
import {
  Controller,
  Get,
  Header,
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
import { parseOffsetPage } from '../postgres/pagination';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';

@CompanyOwnerApi()
@Controller('communications/postgres/companies/:companyId')
export class PostgresHeldDispatchesController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Get('held-dispatches/:campaignId/history')
  @Header('Cache-Control', 'no-store')
  async history(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('campaignId') campaignId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    return readHeldCampaignHistory(
      this.pool,
      { ...identity, companyId },
      campaignId,
    );
  }

  @Get('held-dispatches')
  @Header('Cache-Control', 'no-store')
  async list(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('limit') rawLimit: unknown,
    @Query('offset') rawOffset: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    const { limit, offset } = parseOffsetPage(rawLimit, rawOffset);
    return withOwnerCompanyTransaction(
      this.pool,
      { ...identity, companyId },
      'read',
      async (db) => {
        const { rows } = await db.query<{ campaign_id: string }>(
          `SELECT campaign_id FROM crm_communications.held_dispatches
           WHERE company_id = $1
           ORDER BY campaign_id COLLATE "C"
           LIMIT $2 OFFSET $3`,
          [companyId, limit, offset],
        );
        const total = await db.query<{ total: number }>(
          `SELECT count(campaign_id)::int AS total
           FROM crm_communications.held_dispatches
           WHERE company_id = $1`,
          [companyId],
        );
        return {
          items: rows.map(({ campaign_id }) => ({ campaignId: campaign_id })),
          total: total.rows[0].total,
          limit,
          offset,
        };
      },
    );
  }
}

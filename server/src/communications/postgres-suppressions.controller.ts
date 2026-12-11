import {
  BadRequestException,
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
import type { SuppressionChannel } from './communications.types';

@Controller('communications/postgres/companies/:companyId')
export class PostgresSuppressionsController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Get('suppressions')
  @Header('Cache-Control', 'no-store')
  async list(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('channel') channel: unknown,
    @Query('limit') rawLimit: unknown,
    @Query('offset') rawOffset: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (channel !== undefined && channel !== 'email' && channel !== 'sms') {
      throw new BadRequestException('Specify email or sms as the channel.');
    }
    const { limit, offset } = parseOffsetPage(rawLimit, rawOffset);
    return withOwnerCompanyTransaction(
      this.pool,
      { ...identity, companyId },
      'read',
      async (db) => {
        const filter = `FROM crm_communications.records
          WHERE company_id = $1 AND kind = 'suppression'
            AND ($2::text IS NULL OR payload #>> '{record,channel}' = $2)`;
        const params = [companyId, channel ?? null];
        const { rows } = await db.query<{
          channel: SuppressionChannel;
          value: string;
          reason: string | null;
          createdAt: string | null;
          updatedAt: string | null;
        }>(
          `SELECT payload #>> '{record,channel}' AS channel,
                  payload #>> '{record,value}' AS value,
                  payload #>> '{record,reason}' AS reason,
                  payload #>> '{record,createdAt}' AS "createdAt",
                  payload #>> '{record,updatedAt}' AS "updatedAt"
           ${filter}
           ORDER BY legacy_key COLLATE "C"
           LIMIT $3 OFFSET $4`,
          [...params, limit, offset],
        );
        const total = await db.query<{ total: number }>(
          `SELECT count(*)::int AS total ${filter}`,
          params,
        );
        return { items: rows, total: total.rows[0].total, limit, offset };
      },
    );
  }
}

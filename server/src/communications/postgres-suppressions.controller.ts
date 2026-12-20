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
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import { withOwnerCompanyTransaction } from '../postgres/company-transaction';
import { parseOffsetPage } from '../postgres/pagination';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import type { SuppressionChannel } from './communications.types';
import {
  importedSuppressionValue,
  parseSuppressionWrite,
  recordPostgresSuppressions,
} from './postgres-suppression-writes';

@CompanyOwnerApi()
@Controller('communications/postgres/companies/:companyId')
export class PostgresSuppressionsController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Post('suppressions/unsubscribe')
  @HttpCode(204)
  async unsubscribe(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    await recordPostgresSuppressions(
      this.pool,
      { ...identity, companyId },
      parseSuppressionWrite(body),
    );
  }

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
        const filter = `FROM (
          SELECT payload #>> '{record,channel}' AS channel,
                 payload #>> '{record,value}' AS value,
                 payload #>> '{record,reason}' AS reason,
                 payload #>> '{record,createdAt}' AS "createdAt",
                 payload #>> '{record,updatedAt}' AS "updatedAt",
                 legacy_key AS sort_key
          FROM crm_communications.records
          WHERE company_id = $1 AND kind = 'suppression'
            AND ($2::text IS NULL OR payload #>> '{record,channel}' = $2)
          UNION ALL
          SELECT saved.channel, saved.value, saved.reason,
                 to_char(saved.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                 to_char(saved.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                 saved.value
          FROM crm_communications.runtime_suppressions AS saved
          WHERE saved.company_id = $1 AND ($2::text IS NULL OR saved.channel = $2)
            AND NOT EXISTS (
              SELECT 1 FROM crm_communications.records AS imported
              WHERE imported.company_id = $1 AND imported.kind = 'suppression'
                AND imported.payload #>> '{record,channel}' = saved.channel
                AND (${importedSuppressionValue}) = saved.value
            )
        ) AS visible`;
        const params = [companyId, channel ?? null];
        const { rows } = await db.query<{
          channel: SuppressionChannel;
          value: string;
          reason: string | null;
          createdAt: string | null;
          updatedAt: string | null;
        }>(
          `SELECT channel, value, reason, "createdAt", "updatedAt"
           ${filter}
           ORDER BY channel COLLATE "C", value COLLATE "C", sort_key COLLATE "C"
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

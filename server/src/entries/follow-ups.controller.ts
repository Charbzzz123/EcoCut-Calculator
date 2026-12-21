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
import { parsePageQuery } from '../postgres/pagination';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { CompanyOwnerApi } from '../security/api-access';
import {
  listFollowUps,
  parseFollowUpCommand,
  readFollowUpHistory,
  writeFollowUp,
} from './postgres-follow-ups';

@CompanyOwnerApi()
@Controller('follow-ups/postgres/companies/:companyId')
export class FollowUpsController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  private async scope(auth: string | undefined, companyId: string) {
    const identity = await this.verifier.verifyAuthorization(auth);
    if (!this.pool) throw new ServiceUnavailableException();
    return { pool: this.pool, scope: { ...identity, companyId } };
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Query('limit') limit: unknown,
    @Query('after') after: unknown,
  ) {
    const ctx = await this.scope(auth, companyId);
    const page = parsePageQuery(limit, after);
    if (page.after && (page.after.length > 200 || page.after.includes('\0')))
      throw new BadRequestException();
    return listFollowUps(ctx.pool, ctx.scope, page.after, page.limit);
  }

  @Get(':id/history')
  @Header('Cache-Control', 'no-store')
  async history(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('id') id: string,
    @Query('before') before: unknown,
  ) {
    const ctx = await this.scope(auth, companyId);
    this.checkId(id);
    if (
      before !== undefined &&
      (typeof before !== 'string' ||
        !/^[1-9]\d{0,9}$/.test(before) ||
        Number(before) > 2147483647)
    )
      throw new BadRequestException();
    return readFollowUpHistory(
      ctx.pool,
      ctx.scope,
      id,
      before === undefined ? null : Number(before),
    );
  }

  @Post(':id')
  @HttpCode(200)
  async change(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const ctx = await this.scope(auth, companyId);
    this.checkId(id);
    return writeFollowUp(ctx.pool, ctx.scope, id, parseFollowUpCommand(body));
  }

  private checkId(id: string) {
    if (!id || id.length > 200 || id.includes('\0'))
      throw new BadRequestException();
  }
}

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
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { CompanyOwnerApi } from '../security/api-access';
import {
  changeRelationships,
  parseRelationshipCommand,
  readRelationships,
} from './postgres-customer-relationships';

@CompanyOwnerApi()
@Controller('relationships/postgres/companies/:companyId')
export class CustomerRelationshipsController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}
  private async context(
    auth: string | undefined,
    companyId: string,
    id: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(auth);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!/^[a-f0-9]{64}$/.test(id))
      throw new BadRequestException('Invalid client ID.');
    return { pool: this.pool, scope: { ...identity, companyId } };
  }
  @Get(':id')
  @Header('Cache-Control', 'no-store')
  async read(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('id') id: string,
    @Query('before') before: unknown,
  ) {
    const ctx = await this.context(auth, companyId, id);
    if (
      before !== undefined &&
      (typeof before !== 'string' ||
        !/^[1-9]\d{0,9}$/.test(before) ||
        Number(before) > 2147483647)
    )
      throw new BadRequestException('Invalid history cursor.');
    return readRelationships(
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
    const ctx = await this.context(auth, companyId, id);
    return changeRelationships(
      ctx.pool,
      ctx.scope,
      id,
      parseRelationshipCommand(body),
    );
  }
}

import {
  BadRequestException,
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
import { parsePageQuery } from '../postgres/pagination';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { SALES_STATUSES } from './dto/create-entry.dto';
import { listPostgresEntries, readPostgresEntry } from './postgres-entries';

@Controller('entries/postgres/companies/:companyId')
export class PostgresEntriesController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Get()
  async list(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('limit') rawLimit: unknown,
    @Query('after') after: unknown,
    @Query('salesStatus') rawSalesStatus: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    const page = parsePageQuery(rawLimit, after);
    const salesStatus = SALES_STATUSES.find(
      (status) => status === rawSalesStatus,
    );
    if (rawSalesStatus !== undefined && !salesStatus) {
      throw new BadRequestException('Specify a valid sales status once.');
    }
    return listPostgresEntries(
      this.pool,
      { ...identity, companyId },
      {
        ...page,
        salesStatus: salesStatus ?? null,
      },
    );
  }

  @Get(':entryId')
  async detail(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    return readPostgresEntry(this.pool, { ...identity, companyId }, entryId);
  }
}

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
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import { parsePageQuery } from '../postgres/pagination';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import {
  parseClientContactMatch,
  parseClientContactPatch,
} from './dto/parse-client-contact';
import { updatePostgresClientContact } from './postgres-client-contact';
import {
  parseClientSearch,
  parseClientFilters,
} from './dto/parse-client-search';
import {
  findPostgresClientMatch,
  listPostgresClients,
  readPostgresClient,
  readPostgresClientSummary,
} from './postgres-clients';

const clientIdPattern = /^[a-f0-9]{64}$/;

@CompanyOwnerApi()
@Controller('clients/postgres/companies/:companyId')
export class PostgresClientsController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('limit') rawLimit: unknown,
    @Query('after') after: unknown,
    @Query('q') rawSearch: unknown,
    @Query('relationship') relationship: unknown,
    @Query('open') open: unknown,
    @Query('schedule') schedule: unknown,
    @Query('service') service: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    const page = parsePageQuery(rawLimit, after);
    if (page.after !== null && !clientIdPattern.test(page.after)) {
      throw new BadRequestException('Invalid cursor.');
    }
    return listPostgresClients(
      this.pool,
      { ...identity, companyId },
      {
        ...page,
        ...parseClientSearch(rawSearch),
        ...parseClientFilters(relationship, open, schedule, service),
      },
    );
  }

  @Post('match')
  @HttpCode(200)
  async match(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    const match = await findPostgresClientMatch(
      this.pool,
      { ...identity, companyId },
      parseClientContactMatch(body),
    );
    return { match };
  }

  @Patch(':clientId/contact')
  async updateContact(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('clientId') clientId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!clientIdPattern.test(clientId)) {
      throw new BadRequestException('Invalid client ID.');
    }
    return updatePostgresClientContact(
      this.pool,
      { ...identity, companyId },
      clientId,
      parseClientContactPatch(body),
    );
  }

  @Get(':clientId/summary')
  @Header('Cache-Control', 'no-store')
  async summary(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('clientId') clientId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!clientIdPattern.test(clientId)) {
      throw new BadRequestException('Invalid client ID.');
    }
    return readPostgresClientSummary(
      this.pool,
      { ...identity, companyId },
      clientId,
    );
  }

  @Get(':clientId')
  async detail(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('clientId') clientId: string,
    @Query('limit') rawLimit: unknown,
    @Query('after') after: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!clientIdPattern.test(clientId)) {
      throw new BadRequestException('Invalid client ID.');
    }
    return readPostgresClient(
      this.pool,
      { ...identity, companyId },
      clientId,
      parsePageQuery(rawLimit, after),
    );
  }
}

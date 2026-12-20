import { CompanyOwnerApi, DisabledInDeployment } from '../security/api-access';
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
import { parseCalendarRange } from '../calendar/calendar-range';
import { CompanyCalendarService } from '../calendar/company-calendar.service';
import { withOwnerCompanyTransaction } from '../postgres/company-transaction';
import { parsePageQuery } from '../postgres/pagination';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { listPostgresLocalBookings } from './postgres-local-calendar';

@CompanyOwnerApi()
@Controller('calendar/postgres/companies/:companyId')
export class PostgresCompanyCalendarController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
    private readonly calendars: CompanyCalendarService,
  ) {}

  @Get('events')
  @DisabledInDeployment()
  async list(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('timeMin') rawMin: unknown,
    @Query('timeMax') rawMax: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    const range = parseCalendarRange(rawMin, rawMax);
    await withOwnerCompanyTransaction(
      this.pool,
      { ...identity, companyId },
      'read',
      () => Promise.resolve(),
    );
    return this.calendars.listEvents(companyId, range);
  }

  @Get('local-bookings')
  async listLocalBookings(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('timeMin') rawMin: unknown,
    @Query('timeMax') rawMax: unknown,
    @Query('limit') rawLimit: unknown,
    @Query('after') after: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    return listPostgresLocalBookings(
      this.pool,
      { ...identity, companyId },
      parseCalendarRange(rawMin, rawMax),
      parsePageQuery(rawLimit, after),
    );
  }
}

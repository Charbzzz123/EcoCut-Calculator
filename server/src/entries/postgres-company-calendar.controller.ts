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
import { CompanyCalendarService } from '../calendar/company-calendar.service';
import { withOwnerCompanyTransaction } from '../postgres/company-transaction';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';

const utcTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const maxRangeMs = 62 * 24 * 60 * 60 * 1000;

function parseCalendarTimestamp(value: unknown): string {
  if (typeof value === 'string' && utcTimestamp.test(value)) {
    const date = new Date(value);
    if (Number.isFinite(date.getTime())) {
      const iso = date.toISOString();
      if (value === iso || value === iso.replace('.000Z', 'Z')) return iso;
    }
  }
  throw new BadRequestException(
    'Provide valid UTC timeMin and timeMax timestamps.',
  );
}

@Controller('calendar/postgres/companies/:companyId')
export class PostgresCompanyCalendarController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
    private readonly calendars: CompanyCalendarService,
  ) {}

  @Get('events')
  async list(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('timeMin') rawMin: unknown,
    @Query('timeMax') rawMax: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    const timeMin = parseCalendarTimestamp(rawMin);
    const timeMax = parseCalendarTimestamp(rawMax);
    const duration = Date.parse(timeMax) - Date.parse(timeMin);
    if (duration <= 0 || duration > maxRangeMs) {
      throw new BadRequestException(
        'Choose an increasing time range of up to 62 days.',
      );
    }
    await withOwnerCompanyTransaction(
      this.pool,
      { ...identity, companyId },
      'read',
      () => Promise.resolve(),
    );
    return this.calendars.listEvents(companyId, { timeMin, timeMax });
  }
}

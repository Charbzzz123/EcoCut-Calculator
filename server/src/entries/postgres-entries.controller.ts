import { CompanyOwnerApi, DisabledInDeployment } from '../security/api-access';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { CompanyCalendarService } from '../calendar/company-calendar.service';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import { parsePageQuery } from '../postgres/pagination';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { SALES_STATUSES } from './dto/create-entry.dto';
import {
  parseOpportunityCreation,
  parseOpportunityDetails,
} from './dto/parse-opportunity-creation';
import { updatePostgresOpportunityDetails } from './postgres-opportunity-details';
import { changePostgresOpportunityStatus } from './postgres-opportunity-status';
import { createPostgresOpportunity } from './postgres-opportunity-creation';
import {
  confirmGoogleBookingCancellation,
  executeGoogleBookingCancellation,
  previewGoogleBookingCancellation,
} from './postgres-google-booking-cancellation';
import {
  cancelPostgresJobBooking,
  readPostgresJobBooking,
  recordPostgresJobBooking,
  reschedulePostgresJobBooking,
} from './postgres-job-booking';
import { parseBookingRevision } from './dto/parse-booking-revision';
import { parseLocalBookingChange } from './dto/parse-local-booking-change';
import { listPostgresEntries, readPostgresEntry } from './postgres-entries';
import { readDispatch } from './postgres-dispatch';

@CompanyOwnerApi()
@Controller('entries/postgres/companies/:companyId')
export class PostgresEntriesController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    private readonly calendars: CompanyCalendarService,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Post()
  async create(
    @Headers('authorization') authorization: string | undefined,
    @Headers('idempotency-key') requestId: unknown,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (
      typeof requestId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        requestId,
      )
    ) {
      throw new BadRequestException('Provide a UUID v4 Idempotency-Key.');
    }
    return createPostgresOpportunity(
      this.pool,
      { ...identity, companyId },
      requestId,
      parseOpportunityCreation(body),
    );
  }

  @Get()
  async list(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('limit') rawLimit: unknown,
    @Query('after') after: unknown,
    @Query('salesStatus') rawSalesStatus: unknown,
    @Query('toSchedule') toSchedule: unknown,
    @Query('dispatch') dispatch: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    const page = parsePageQuery(rawLimit, after);
    if (dispatch !== undefined) {
      if (
        (dispatch !== '1' && dispatch !== 'clock') ||
        [rawLimit, after, rawSalesStatus, toSchedule].some(
          (v) => v !== undefined,
        )
      ) {
        throw new BadRequestException(
          'Choose a dispatch view without other filters.',
        );
      }
      return readDispatch(
        this.pool,
        { ...identity, companyId },
        dispatch === 'clock',
      );
    }
    const salesStatus = SALES_STATUSES.find(
      (status) => status === rawSalesStatus,
    );
    if (rawSalesStatus !== undefined && !salesStatus) {
      throw new BadRequestException('Specify a valid sales status once.');
    }
    if (
      toSchedule !== undefined &&
      (toSchedule !== '1' || rawSalesStatus !== undefined)
    ) {
      throw new BadRequestException('Use toSchedule=1 without a sales status.');
    }
    return listPostgresEntries(
      this.pool,
      { ...identity, companyId },
      {
        ...page,
        salesStatus: salesStatus ?? null,
        toSchedule: toSchedule === '1',
      },
    );
  }

  @Post(':entryId/accept')
  @HttpCode(200)
  async accept(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    return changePostgresOpportunityStatus(
      this.pool,
      { ...identity, companyId },
      entryId,
      'accepted',
    );
  }

  @Patch(':entryId/sales-status')
  async changeSalesStatus(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).some(
        (key) => key !== 'salesStatus' && key !== 'expectedSalesStatus',
      )
    )
      throw new BadRequestException('Provide a valid salesStatus.');
    const change = body as Record<string, unknown>;
    const target = SALES_STATUSES.find(
      (status) => change.salesStatus === status,
    );
    if (!target) throw new BadRequestException('Provide a valid salesStatus.');
    const expected = SALES_STATUSES.find(
      (status) => change.expectedSalesStatus === status,
    );
    if ('expectedSalesStatus' in change && !expected)
      throw new BadRequestException('Provide a valid expectedSalesStatus.');
    return changePostgresOpportunityStatus(
      this.pool,
      { ...identity, companyId },
      entryId,
      target,
      expected,
    );
  }

  @Get(':entryId/calendar/verification')
  @DisabledInDeployment()
  async verifyBooking(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    const entry = await readPostgresEntry(
      this.pool,
      { ...identity, companyId },
      entryId,
    );
    const booking = entry.calendar;
    if (!booking?.eventId) {
      throw new ConflictException(
        'This job has no linked Google Calendar booking.',
      );
    }
    await this.calendars.verifyBooking(companyId, entryId, {
      eventId: booking.eventId,
      start: booking.start,
      end: booking.end,
    });
    return { verified: true };
  }

  @Post(':entryId/calendar/cancellation-requests')
  @DisabledInDeployment()
  async previewBookingCancellation(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    return previewGoogleBookingCancellation(
      this.pool,
      { ...identity, companyId },
      entryId,
      this.calendars,
    );
  }

  @Post(':entryId/calendar/cancellation-requests/:requestId/confirm')
  @HttpCode(200)
  @DisabledInDeployment()
  async confirmBookingCancellation(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Param('requestId', new ParseUUIDPipe({ version: '4' })) requestId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    return confirmGoogleBookingCancellation(
      this.pool,
      { ...identity, companyId },
      entryId,
      requestId,
      this.calendars,
    );
  }

  @Post(':entryId/calendar/cancellation-requests/:requestId/execute')
  @HttpCode(200)
  @DisabledInDeployment()
  async executeBookingCancellation(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Param('requestId', new ParseUUIDPipe({ version: '4' })) requestId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    return executeGoogleBookingCancellation(
      this.pool,
      { ...identity, companyId },
      entryId,
      requestId,
      this.calendars,
    );
  }

  @Get(':entryId/calendar')
  async booking(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    return readPostgresJobBooking(
      this.pool,
      { ...identity, companyId },
      entryId,
    );
  }

  @Patch(':entryId/calendar')
  async rescheduleLocally(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    const { expectedRevision, booking, reviewedStart } =
      parseLocalBookingChange(body, true);
    return reschedulePostgresJobBooking(
      this.pool,
      { ...identity, companyId },
      entryId,
      expectedRevision,
      booking,
      reviewedStart,
    );
  }

  @Put(':entryId/calendar')
  async bookLocally(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    const { expectedRevision, booking } = parseLocalBookingChange(body);
    return recordPostgresJobBooking(
      this.pool,
      { ...identity, companyId },
      entryId,
      expectedRevision,
      booking,
    );
  }

  @Delete(':entryId/calendar')
  async cancelBooking(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Query('expectedRevision') expectedRevision: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    return cancelPostgresJobBooking(
      this.pool,
      { ...identity, companyId },
      entryId,
      parseBookingRevision(expectedRevision),
    );
  }

  @Put(':entryId/details')
  async updateDetails(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    return updatePostgresOpportunityDetails(
      this.pool,
      { ...identity, companyId },
      entryId,
      parseOpportunityDetails(body),
    );
  }

  @Get(':entryId')
  async detail(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Query('includeBookingRevision') revision: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    if (!entryId || entryId.includes('\0')) {
      throw new BadRequestException('Invalid entry ID.');
    }
    if (revision !== undefined && revision !== '1') {
      throw new BadRequestException('Use includeBookingRevision=1.');
    }
    return readPostgresEntry(
      this.pool,
      { ...identity, companyId },
      entryId,
      revision === '1',
    );
  }
}

import { CompanyOwnerApi } from '../security/api-access';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import { parsePageQuery } from '../postgres/pagination';
import type { EndAssignmentRunDto } from './dto/end-assignment-run.dto';
import { parseClockAction } from './dto/parse-clock-action';
import { parseCreateHoursEntry } from './dto/parse-create-hours-entry';
import { parseUpdateHoursEntry } from './dto/parse-update-hours-entry';
import {
  parseEmployeeProfilePatch,
  parseNewEmployeeProfile,
} from './dto/parse-employee-profile';
import { parseStartNextJobAssignment } from './dto/parse-start-next-job-assignment';
import type { UpdateScheduledHistoryDto } from './dto/update-scheduled-history.dto';
import { PostgresJobRunsService } from './postgres-job-runs.service';

const scheduleFields = [
  'siteLabel',
  'address',
  'scheduledStart',
  'scheduledEnd',
] as const satisfies readonly (keyof UpdateScheduledHistoryDto)[];

function parseSchedulePatch(body: unknown): UpdateScheduledHistoryDto {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Provide a schedule change.');
  }
  const fields = Object.entries(body);
  if (
    fields.length === 0 ||
    fields.some(
      ([field, value]) =>
        !scheduleFields.some((allowed) => allowed === field) ||
        typeof value !== 'string' ||
        !value.trim(),
    )
  ) {
    throw new BadRequestException('Use non-empty text for schedule fields.');
  }
  return Object.fromEntries(fields);
}

@CompanyOwnerApi()
@Controller('employees/postgres/companies/:companyId')
export class PostgresJobRunsController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    private readonly jobRuns: PostgresJobRunsService,
  ) {}

  @Post('roster')
  async createProfile(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.changeRoster(identity, companyId, {
      type: 'create',
      profile: parseNewEmployeeProfile(body),
    });
  }

  @Patch('roster/:employeeId')
  async editProfile(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('employeeId') employeeId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.changeRoster(identity, companyId, {
      type: 'edit',
      employeeId,
      profile: parseEmployeeProfilePatch(body),
    });
  }

  @Post('roster/:employeeId/:action')
  async changeProfileStatus(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('employeeId') employeeId: string,
    @Param('action') action: string,
  ) {
    if (action !== 'archive' && action !== 'restore')
      throw new NotFoundException();
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.changeRoster(identity, companyId, {
      type: 'status',
      employeeId,
      status: action === 'archive' ? 'inactive' : 'active',
    });
  }

  @Post('hours/clock')
  async clock(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.clock(identity, companyId, parseClockAction(body));
  }

  @Post('hours')
  async logHours(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.logHours(
      identity,
      companyId,
      parseCreateHoursEntry(body),
    );
  }

  @Patch('hours/:entryId')
  async editManualHours(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.editManualHours(
      identity,
      companyId,
      entryId,
      parseUpdateHoursEntry(body),
    );
  }

  @Delete('hours/:entryId')
  @HttpCode(204)
  async removeManualHours(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    await this.jobRuns.removeManualHours(identity, companyId, entryId);
  }

  @Post('assignments/start-next-job')
  async createAssignment(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.createAssignment(
      identity,
      companyId,
      parseStartNextJobAssignment(body),
    );
  }

  @Get('reporting/lifecycle')
  async readLifecycleReport(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('from') from: unknown,
    @Query('to') to: unknown,
    @Query('employeeIds') employeeIds: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (
      (from !== undefined && typeof from !== 'string') ||
      (to !== undefined && typeof to !== 'string') ||
      (employeeIds !== undefined && typeof employeeIds !== 'string')
    ) {
      throw new BadRequestException('Specify each report filter once.');
    }
    return this.jobRuns.readLifecycleReport(identity, companyId, {
      from: from?.trim() || null,
      to: to?.trim() || null,
      employeeIds: employeeIds?.split(','),
    });
  }

  @Get('job-options')
  async readJobOptions(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.readJobOptions(identity, companyId);
  }

  @Get('readiness')
  async readReadiness(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.readReadiness(identity, companyId);
  }

  @Get(':collection')
  async listCrewRecords(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('collection') collection: string,
    @Query('limit') rawLimit: unknown,
    @Query('after') after: unknown,
    @Query('view') view: unknown,
    @Query('job') job: unknown,
  ) {
    if (
      collection !== 'history' &&
      collection !== 'roster' &&
      collection !== 'hours'
    ) {
      throw new NotFoundException();
    }
    const identity = await this.verifier.verifyAuthorization(authorization);
    const page = parsePageQuery(rawLimit, after);
    if (view !== undefined || job !== undefined) {
      if (
        collection !== 'history' ||
        (view !== 'runs' && view !== 'totals') ||
        (job !== undefined &&
          (typeof job !== 'string' || !job.trim() || job.includes('\0'))) ||
        (view === 'totals' &&
          (!job || rawLimit !== undefined || after !== undefined))
      )
        throw new BadRequestException(
          'Choose a valid run history view and job.',
        );
      return this.jobRuns.reviewRuns(
        identity,
        companyId,
        job ?? null,
        view === 'totals',
        page.limit,
        page.after,
      );
    }
    return this.jobRuns.listCrewRecords(
      identity,
      companyId,
      collection,
      page.limit,
      page.after,
    );
  }

  @Get('history/:entryId')
  async readHistory(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.readHistory(identity, companyId, entryId);
  }

  @Patch('history/:entryId/schedule')
  async updateSchedule(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.updateSchedule(
      identity,
      companyId,
      entryId,
      parseSchedulePatch(body),
    );
  }

  @Post('history/:entryId/reassign')
  async reassign(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Body('employeeId') employeeId: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (typeof employeeId !== 'string' || !employeeId.trim()) {
      throw new BadRequestException('employeeId is required for reassignment.');
    }
    return this.jobRuns.reassign(identity, companyId, entryId, { employeeId });
  }

  @Post('history/:entryId/complete')
  async complete(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.complete(identity, companyId, entryId);
  }

  @Post('history/:entryId/cancel')
  async cancel(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.cancel(identity, companyId, entryId);
  }

  @Post('history/:entryId/start')
  async start(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.start(identity, companyId, entryId);
  }

  @Post('history/:entryId/clock-out')
  async clockOut(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Body('reason') reason: unknown,
    @Body('activeIds') activeIds: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (reason !== undefined && typeof reason !== 'string') {
      throw new BadRequestException('Clock-out reason must be text.');
    }
    if (activeIds !== undefined && !reason?.trim())
      throw new BadRequestException('Enter a reason for leaving early.');
    return this.jobRuns.clockOut(
      identity,
      companyId,
      entryId,
      reason,
      parseActiveIds(activeIds),
    );
  }

  @Post('history/:entryId/end')
  async finish(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Body() body: EndAssignmentRunDto & { activeIds?: unknown } = {},
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.finish(
      identity,
      companyId,
      entryId,
      body.completionNote ?? null,
      parseActiveIds(body.activeIds),
    );
  }
}
function parseActiveIds(ids: unknown): string[] | undefined {
  if (ids === undefined) return;
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    !ids.every((id: unknown) => typeof id === 'string' && id.trim()) ||
    new Set(ids).size !== ids.length
  )
    throw new BadRequestException('Review the active crew.');
  return ids as string[];
}

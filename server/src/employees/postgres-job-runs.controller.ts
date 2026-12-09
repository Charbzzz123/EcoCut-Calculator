import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import type { EndAssignmentRunDto } from './dto/end-assignment-run.dto';
import { PostgresJobRunsService } from './postgres-job-runs.service';

@Controller('employees/postgres/companies/:companyId/history/:entryId')
export class PostgresJobRunsController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    private readonly jobRuns: PostgresJobRunsService,
  ) {}

  @Get()
  async readHistory(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.readHistory(identity, companyId, entryId);
  }

  @Post('start')
  async start(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.start(identity, companyId, entryId);
  }

  @Post('end')
  async finish(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('entryId') entryId: string,
    @Body() body: EndAssignmentRunDto = {},
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    return this.jobRuns.finish(
      identity,
      companyId,
      entryId,
      body.completionNote ?? null,
    );
  }
}

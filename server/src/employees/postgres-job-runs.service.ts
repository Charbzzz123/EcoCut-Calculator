import { readRunReview } from './postgres-run-review';
import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import type { VerifiedEntraIdentity } from '../auth/entra-token-verifier.js';
import type { EmployeeLifecycleReportFilters } from './crew-lifecycle-report';
import type { CreateStartNextJobAssignmentDto } from './dto/create-start-next-job-assignment.dto';
import type { CreateHoursEntryDto } from './dto/create-hours-entry.dto';
import type { CreateClockActionDto } from './dto/create-clock-action.dto';
import type { UpdateHoursEntryDto } from './dto/update-hours-entry.dto';
import type { ReassignScheduledHistoryDto } from './dto/reassign-scheduled-history.dto';
import type { UpdateScheduledHistoryDto } from './dto/update-scheduled-history.dto';
import {
  applyPostgresJobRun,
  applyPostgresRosterChange,
  listPostgresCrewRecords,
  readPostgresCrewReadiness,
  readPostgresJobHistory,
  readPostgresJobOptions,
  readPostgresLifecycleReport,
  type CrewCollection,
  type RosterChange,
} from './postgres-job-runs.js';

@Injectable()
export class PostgresJobRunsService {
  constructor(
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  clock(
    identity: VerifiedEntraIdentity,
    companyId: string,
    payload: CreateClockActionDto,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      { type: 'clock', payload },
    );
  }

  logHours(
    identity: VerifiedEntraIdentity,
    companyId: string,
    payload: CreateHoursEntryDto,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      { type: 'log-hours', payload },
    );
  }

  editManualHours(
    identity: VerifiedEntraIdentity,
    companyId: string,
    hoursId: string,
    payload: UpdateHoursEntryDto,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      { type: 'edit-hours', hoursId, payload },
    );
  }

  removeManualHours(
    identity: VerifiedEntraIdentity,
    companyId: string,
    hoursId: string,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      { type: 'remove-hours', hoursId },
    );
  }

  createAssignment(
    identity: VerifiedEntraIdentity,
    companyId: string,
    payload: CreateStartNextJobAssignmentDto,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      { type: 'create', payload },
    );
  }

  readLifecycleReport(
    identity: VerifiedEntraIdentity,
    companyId: string,
    filters: EmployeeLifecycleReportFilters,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return readPostgresLifecycleReport(
      this.pool,
      { ...identity, companyId },
      filters,
    );
  }

  readJobOptions(identity: VerifiedEntraIdentity, companyId: string) {
    if (!this.pool) throw new ServiceUnavailableException();
    return readPostgresJobOptions(this.pool, { ...identity, companyId });
  }

  readReadiness(identity: VerifiedEntraIdentity, companyId: string) {
    if (!this.pool) throw new ServiceUnavailableException();
    return readPostgresCrewReadiness(this.pool, { ...identity, companyId });
  }

  reviewRuns(
    identity: VerifiedEntraIdentity,
    companyId: string,
    job: string | null,
    summary: boolean,
    limit: number,
    after: string | null,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return readRunReview(
      this.pool,
      { ...identity, companyId },
      job,
      summary,
      limit,
      after,
    );
  }

  listCrewRecords(
    identity: VerifiedEntraIdentity,
    companyId: string,
    collection: CrewCollection,
    limit: number,
    after: string | null,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return listPostgresCrewRecords(
      this.pool,
      { ...identity, companyId },
      collection,
      limit,
      after,
    );
  }

  readHistory(
    identity: VerifiedEntraIdentity,
    companyId: string,
    historyId: string,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return readPostgresJobHistory(
      this.pool,
      { ...identity, companyId },
      historyId,
    );
  }

  start(identity: VerifiedEntraIdentity, companyId: string, historyId: string) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      {
        type: 'start',
        historyId,
      },
    );
  }

  finish(
    identity: VerifiedEntraIdentity,
    companyId: string,
    historyId: string,
    completionNote?: string | null,
    activeIds?: string[],
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      {
        type: 'finish',
        historyId,
        completionNote,
        activeIds,
      },
    );
  }

  clockOut(
    identity: VerifiedEntraIdentity,
    companyId: string,
    historyId: string,
    reason?: string,
    activeIds?: string[],
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      { type: 'clock-out', historyId, reason, activeIds },
    );
  }

  updateSchedule(
    identity: VerifiedEntraIdentity,
    companyId: string,
    historyId: string,
    patch: UpdateScheduledHistoryDto,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      { type: 'schedule', historyId, patch },
    );
  }

  cancel(
    identity: VerifiedEntraIdentity,
    companyId: string,
    historyId: string,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      { type: 'cancel', historyId },
    );
  }

  reassign(
    identity: VerifiedEntraIdentity,
    companyId: string,
    historyId: string,
    payload: ReassignScheduledHistoryDto,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      { type: 'reassign', historyId, payload },
    );
  }

  complete(
    identity: VerifiedEntraIdentity,
    companyId: string,
    historyId: string,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresJobRun(
      this.pool,
      { ...identity, companyId },
      { type: 'complete', historyId },
    );
  }

  changeRoster(
    identity: VerifiedEntraIdentity,
    companyId: string,
    change: RosterChange,
  ) {
    if (!this.pool) throw new ServiceUnavailableException();
    return applyPostgresRosterChange(
      this.pool,
      { ...identity, companyId },
      change,
    );
  }
}

import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EntriesModule } from '../entries/entries.module';
import { EmployeesController } from './employees.controller';
import { EmployeesRepository } from './employees.repository';
import { EmployeesService } from './employees.service';
import { createSyntheticJobRunPool } from './postgres-job-runs.config';
import { PostgresJobRunsController } from './postgres-job-runs.controller';
import {
  POSTGRES_JOB_RUN_POOL,
  PostgresJobRunsService,
} from './postgres-job-runs.service';

@Module({
  imports: [AuthModule, EntriesModule],
  controllers: [EmployeesController, PostgresJobRunsController],
  providers: [
    EmployeesService,
    EmployeesRepository,
    PostgresJobRunsService,
    {
      provide: POSTGRES_JOB_RUN_POOL,
      useFactory: createSyntheticJobRunPool,
    },
  ],
  exports: [EmployeesService],
})
export class EmployeesModule {}

import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EntriesModule } from '../entries/entries.module';
import { EmployeesController } from './employees.controller';
import { EmployeesRepository } from './employees.repository';
import { EmployeesService } from './employees.service';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { PostgresJobRunsController } from './postgres-job-runs.controller';
import { PostgresJobRunsService } from './postgres-job-runs.service';

@Module({
  imports: [AuthModule, EntriesModule, SyntheticPostgresModule],
  controllers: [EmployeesController, PostgresJobRunsController],
  providers: [EmployeesService, EmployeesRepository, PostgresJobRunsService],
  exports: [EmployeesService],
})
export class EmployeesModule {}

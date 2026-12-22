import { RetentionController } from './retention.controller';
import { CustomerRelationshipsController } from './customer-relationships.controller';
import { FollowUpsController } from './follow-ups.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CompanyCalendarService } from '../calendar/company-calendar.service';
import { PostgresCompanyCalendarController } from './postgres-company-calendar.controller';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { PostgresClientsController } from './postgres-clients.controller';
import { PostgresEntriesController } from './postgres-entries.controller';

@Module({
  imports: [AuthModule, SyntheticPostgresModule],
  controllers: [
    PostgresEntriesController,
    FollowUpsController,
    RetentionController,
    CustomerRelationshipsController,
    PostgresClientsController,
    PostgresCompanyCalendarController,
  ],
  providers: [CompanyCalendarService],
})
export class PostgresEntriesModule {}

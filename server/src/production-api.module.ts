import { InventoryModule } from './inventory/inventory.module';
import { HealthController } from './health/health.controller';
import { FinanceContractsModule } from './finance/finance-contracts.module';
import { CompanyHubModule } from './hub/company-hub.module';
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { PostgresAddressUsageModule } from './addresses/postgres-address-usage.module';
import { PostgresEntriesModule } from './entries/postgres-entries.module';
import { PostgresJobRunsController } from './employees/postgres-job-runs.controller';
import { PostgresJobRunsService } from './employees/postgres-job-runs.service';
import { PostgresCommunicationsController } from './communications/postgres-communications.controller';
import { PostgresHeldDispatchesController } from './communications/postgres-held-dispatches.controller';
import { PostgresSuppressionsController } from './communications/postgres-suppressions.controller';
import { SyntheticPostgresModule } from './postgres/synthetic-postgres.module';
import { PostgresReconciliationModule } from './storage/postgres-reconciliation.module';
import { CompanyApiGuard } from './security/company-api.guard';

// The deployed API excludes legacy SQLite routes and synthetic rehearsal endpoints.
@Module({
  imports: [
    AuthModule,
    CompanyHubModule,
    FinanceContractsModule,
    InventoryModule,
    SyntheticPostgresModule,
    PostgresAddressUsageModule,
    PostgresEntriesModule,
    PostgresReconciliationModule,
  ],
  controllers: [
    HealthController,
    AppController,
    PostgresJobRunsController,
    PostgresCommunicationsController,
    PostgresHeldDispatchesController,
    PostgresSuppressionsController,
  ],
  providers: [
    AppService,
    PostgresJobRunsService,
    { provide: APP_GUARD, useClass: CompanyApiGuard },
  ],
})
export class ProductionApiModule {}

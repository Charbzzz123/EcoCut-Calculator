import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { PostgresReconciliationController } from './postgres-reconciliation.controller';

@Module({
  imports: [AuthModule, SyntheticPostgresModule],
  controllers: [PostgresReconciliationController],
})
export class PostgresReconciliationModule {}

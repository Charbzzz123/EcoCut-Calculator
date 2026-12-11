import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { PostgresAddressUsageController } from './postgres-address-usage.controller';

@Module({
  imports: [AuthModule, SyntheticPostgresModule],
  controllers: [PostgresAddressUsageController],
})
export class PostgresAddressUsageModule {}

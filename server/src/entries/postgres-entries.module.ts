import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { PostgresEntriesController } from './postgres-entries.controller';

@Module({
  imports: [AuthModule, SyntheticPostgresModule],
  controllers: [PostgresEntriesController],
})
export class PostgresEntriesModule {}

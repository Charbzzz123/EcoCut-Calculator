import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { PostgresCommunicationsController } from './postgres-communications.controller';

@Module({
  imports: [AuthModule, SyntheticPostgresModule],
  controllers: [PostgresCommunicationsController],
})
export class PostgresCommunicationsModule {}

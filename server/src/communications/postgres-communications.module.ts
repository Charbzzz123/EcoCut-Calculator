import { PostgresChatRehearsalController } from './postgres-chat-rehearsal.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { PostgresCommunicationsController } from './postgres-communications.controller';
import { PostgresHeldDispatchesController } from './postgres-held-dispatches.controller';
import { PostgresSuppressionsController } from './postgres-suppressions.controller';

@Module({
  imports: [AuthModule, SyntheticPostgresModule],
  controllers: [
    PostgresChatRehearsalController,
    PostgresCommunicationsController,
    PostgresHeldDispatchesController,
    PostgresSuppressionsController,
  ],
})
export class PostgresCommunicationsModule {}

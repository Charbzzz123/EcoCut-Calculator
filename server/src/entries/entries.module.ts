import { Module } from '@nestjs/common';
import { CommunicationsModule } from '../communications/communications.module';
import { EntriesController } from './entries.controller';
import { EntriesRepository } from './entries.repository';
import { EntriesService } from './entries.service';
import { PostgresEntriesModule } from './postgres-entries.module';

@Module({
  imports: [CommunicationsModule, PostgresEntriesModule],
  controllers: [EntriesController],
  providers: [EntriesService, EntriesRepository],
  exports: [EntriesService],
})
export class EntriesModule {}

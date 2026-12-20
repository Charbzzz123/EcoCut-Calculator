import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { InventoryController } from './inventory.controller';
@Module({
  imports: [AuthModule, SyntheticPostgresModule],
  controllers: [InventoryController],
})
export class InventoryModule {}

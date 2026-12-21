import { StockController } from './stock.controller';
import { EquipmentLifecycleController } from './equipment-lifecycle.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { InventoryController } from './inventory.controller';
@Module({
  imports: [AuthModule, SyntheticPostgresModule],
  controllers: [
    InventoryController,
    EquipmentLifecycleController,
    StockController,
  ],
})
export class InventoryModule {}

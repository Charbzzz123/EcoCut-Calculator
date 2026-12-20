import { FinanceExpensesController } from './finance-expenses.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { FinanceContractsController } from './finance-contracts.controller';
@Module({
  imports: [AuthModule, SyntheticPostgresModule],
  controllers: [FinanceContractsController, FinanceExpensesController],
})
export class FinanceContractsModule {}

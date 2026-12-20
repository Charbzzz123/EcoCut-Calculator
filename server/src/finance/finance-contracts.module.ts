import { FinanceCashController } from './finance-cash.controller';
import { FinanceExpensesController } from './finance-expenses.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { FinanceContractsController } from './finance-contracts.controller';
@Module({
  imports: [AuthModule, SyntheticPostgresModule],
  controllers: [
    FinanceCashController,
    FinanceContractsController,
    FinanceExpensesController,
  ],
})
export class FinanceContractsModule {}

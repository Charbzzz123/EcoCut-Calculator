import { CompanyDashboardController } from './company-dashboard.controller';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SyntheticPostgresModule } from '../postgres/synthetic-postgres.module';
import { CompanyHubController } from './company-hub.controller';
import { CompanyHubService } from './company-hub.service';

@Module({
  imports: [AuthModule, SyntheticPostgresModule],
  controllers: [CompanyHubController, CompanyDashboardController],
  providers: [CompanyHubService],
})
export class CompanyHubModule {}

import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { AddressesModule } from './addresses/addresses.module';
import { PostgresAddressUsageModule } from './addresses/postgres-address-usage.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { CalendarModule } from './calendar/calendar.module';
import { CommunicationsModule } from './communications/communications.module';
import { PostgresCommunicationsModule } from './communications/postgres-communications.module';
import { EmployeesModule } from './employees/employees.module';
import { EntriesModule } from './entries/entries.module';
import { PostgresReconciliationModule } from './storage/postgres-reconciliation.module';

@Module({
  imports: [
    AuthModule,
    AddressesModule,
    PostgresAddressUsageModule,
    CalendarModule,
    EntriesModule,
    CommunicationsModule,
    PostgresCommunicationsModule,
    PostgresReconciliationModule,
    EmployeesModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}

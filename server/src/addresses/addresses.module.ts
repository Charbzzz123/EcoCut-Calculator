import { Module } from '@nestjs/common';
import { AddressesController } from './addresses.controller';
import {
  AddressesUsageRepository,
  type AddressUsageStore,
} from './addresses.repository';
import { AddressesService } from './addresses.service';
import { PostgresAddressesUsageRepository } from './postgres-addresses.repository';

function createUsageStore(): AddressUsageStore {
  const connectionString = process.env.ECOGRAND_SYNTHETIC_ADDRESS_DATABASE_URL;
  if (connectionString === undefined) return new AddressesUsageRepository();

  const url = new URL(connectionString);
  if (
    !['development', 'test'].includes(process.env.NODE_ENV ?? '') ||
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.search.length > 0 ||
    !/^\/ecogrand_test_[a-z0-9_]+$/.test(url.pathname)
  ) {
    throw new Error(
      'Synthetic address storage requires a local test database.',
    );
  }
  const googleKey = process.env.GOOGLE_MAPS_API_KEY?.trim();
  if (
    googleKey &&
    !(process.env.NODE_ENV === 'test' && googleKey === 'test-key')
  ) {
    throw new Error(
      'Remove the Google Maps credential for synthetic address storage.',
    );
  }
  const companyId = process.env.ECOGRAND_SYNTHETIC_ADDRESS_COMPANY_ID;
  const accountKey = process.env.ECOGRAND_SYNTHETIC_ADDRESS_ACCOUNT_KEY;
  if (
    !companyId ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(companyId) ||
    !accountKey ||
    !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(accountKey)
  ) {
    throw new Error(
      'Synthetic address storage requires a company and account key.',
    );
  }
  return new PostgresAddressesUsageRepository(connectionString, {
    companyId,
    accountKey,
    issuer: 'urn:ecogrand:synthetic',
    subject: 'address-usage',
  });
}

@Module({
  controllers: [AddressesController],
  providers: [
    AddressesService,
    { provide: AddressesUsageRepository, useFactory: createUsageStore },
  ],
  exports: [AddressesService],
})
export class AddressesModule {}

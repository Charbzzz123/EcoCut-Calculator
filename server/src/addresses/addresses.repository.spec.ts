import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AddressesUsageRepository } from './addresses.repository';

describe('AddressesUsageRepository', () => {
  let dataDirectory: string;
  let firstRepository: AddressesUsageRepository;
  let secondRepository: AddressesUsageRepository;
  let previousDatabasePath: string | undefined;

  beforeEach(() => {
    previousDatabasePath = process.env.ADDRESS_USAGE_DB_PATH;
    dataDirectory = mkdtempSync(join(tmpdir(), 'ecocut-address-usage-'));
    process.env.ADDRESS_USAGE_DB_PATH = join(dataDirectory, 'usage.db');
    firstRepository = new AddressesUsageRepository();
    secondRepository = new AddressesUsageRepository();
  });

  afterEach(() => {
    firstRepository.onModuleDestroy();
    secondRepository.onModuleDestroy();
    if (previousDatabasePath === undefined) {
      delete process.env.ADDRESS_USAGE_DB_PATH;
    } else {
      process.env.ADDRESS_USAGE_DB_PATH = previousDatabasePath;
    }
    rmSync(dataDirectory, { recursive: true, force: true });
  });

  it('reserves requests atomically across repositories sharing the database', () => {
    const firstAttempt = firstRepository.tryReserveRequest(
      '2026-12',
      'autocomplete_requests',
      2,
    );
    const secondAttempt = secondRepository.tryReserveRequest(
      '2026-12',
      'autocomplete_requests',
      2,
    );
    const thirdAttempt = firstRepository.tryReserveRequest(
      '2026-12',
      'autocomplete_requests',
      2,
    );

    expect([firstAttempt, secondAttempt, thirdAttempt]).toEqual([
      true,
      true,
      false,
    ]);
    expect(
      secondRepository.getMonthlyCounts('2026-12').autocomplete_requests,
    ).toBe(2);
  });
});

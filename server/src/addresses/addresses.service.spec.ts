import type { AddressesUsageRepository } from './addresses.repository';
import { Logger } from '@nestjs/common';
import { AddressesService } from './addresses.service';
import type { AddressUsageMetric } from './addresses.types';

interface MonthlyUsage {
  readonly autocomplete_requests: number;
  readonly place_details_requests: number;
}

class FakeAddressesUsageRepository {
  private readonly store = new Map<string, MonthlyUsage>();

  getMonthlyCounts(monthKey: string): MonthlyUsage {
    return this.store.get(monthKey) ?? this.emptyUsage();
  }

  tryReserveRequest(
    monthKey: string,
    metric: AddressUsageMetric,
    cap: number,
  ): boolean {
    const current = this.getMonthlyCounts(monthKey);
    if (current[metric] >= cap) {
      return false;
    }
    this.store.set(monthKey, { ...current, [metric]: current[metric] + 1 });
    return true;
  }

  private emptyUsage(): MonthlyUsage {
    return {
      autocomplete_requests: 0,
      place_details_requests: 0,
    };
  }
}

describe('AddressesService', () => {
  let service: AddressesService;
  let repository: FakeAddressesUsageRepository;
  const currentMonth = new Date().toISOString().slice(0, 7);

  beforeEach(() => {
    jest.restoreAllMocks();
    process.env.ADDRESS_PROVIDER = 'google';
    process.env.GOOGLE_MAPS_API_KEY = 'test-key';
    process.env.ADDRESS_AUTOCOMPLETE_CAP_MONTHLY = '10';
    process.env.ADDRESS_DETAILS_CAP_MONTHLY = '10';
    repository = new FakeAddressesUsageRepository();
    service = new AddressesService(
      repository as unknown as AddressesUsageRepository,
    );
  });

  it('returns too_short without calling provider', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const response = await service.suggest('ab');

    expect(response.status).toBe('too_short');
    expect(response.suggestions).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns quota_reached for autocomplete when cap is hit', async () => {
    process.env.ADDRESS_AUTOCOMPLETE_CAP_MONTHLY = '1';
    repository.tryReserveRequest(currentMonth, 'autocomplete_requests', 10);
    service = new AddressesService(
      repository as unknown as AddressesUsageRepository,
    );

    const fetchSpy = jest.spyOn(global, 'fetch');
    const response = await service.suggest('123 Main');

    expect(response.status).toBe('quota_reached');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('maps autocomplete suggestions and reserves usage before the provider request', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          suggestions: [
            {
              placePrediction: {
                placeId: 'place-1',
                text: { text: '123 Main St, Montreal, QC, Canada' },
                structuredFormat: {
                  mainText: { text: '123 Main St' },
                  secondaryText: { text: 'Montreal, QC, Canada' },
                },
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const response = await service.suggest('123 Main', 'session-1');

    expect(response.status).toBe('ok');
    expect(response.suggestions).toEqual([
      {
        id: 'place-1',
        label: '123 Main St, Montreal, QC, Canada',
        primaryText: '123 Main St',
        secondaryText: 'Montreal, QC, Canada',
      },
    ]);
    expect(response.usage.counts.autocompleteRequests).toBe(1);
  });

  it('counts failed provider attempts and blocks later calls at the monthly cap', async () => {
    process.env.ADDRESS_AUTOCOMPLETE_CAP_MONTHLY = '1';
    service = new AddressesService(
      repository as unknown as AddressesUsageRepository,
    );
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('provider unavailable', { status: 503 }));

    const first = await service.suggest('123 Main');
    const second = await service.suggest('456 Oak');

    expect(first.status).toBe('provider_error');
    expect(first.usage.counts.autocompleteRequests).toBe(1);
    expect(second.status).toBe('quota_reached');
    expect(second.usage.counts.autocompleteRequests).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('does not log provider response bodies or thrown error text', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const privateText =
      'Alice Smith 123 Main Street alice@example.com +15145550000';
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response(privateText, { status: 503 }))
      .mockRejectedValueOnce(new Error(privateText));

    await service.suggest('123 Main');
    await service.suggest('456 Oak');

    const loggedText = warn.mock.calls.flat().join(' ');
    expect(loggedText).not.toContain(privateText);
    expect(loggedText).not.toContain('alice@example.com');
    expect(loggedText).toContain('503');
  });

  it('reserves no usage when the provider is not configured', async () => {
    process.env.GOOGLE_MAPS_API_KEY = '';
    service = new AddressesService(
      repository as unknown as AddressesUsageRepository,
    );
    const response = await service.suggest('123 Main');

    expect(response.status).toBe('provider_unconfigured');
    expect(response.usage.counts.autocompleteRequests).toBe(0);
  });

  it('requires suggestion id for validation', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');
    const response = await service.validate({});

    expect(response.verified).toBe(false);
    expect(response.status).toBe('missing_selection');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('validates a selected address and returns normalized payload', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'place-1',
          formattedAddress: '123 Main St, Montreal, QC H1H 1H1, Canada',
          addressComponents: [
            { longText: '123', shortText: '123', types: ['street_number'] },
            { longText: 'Main St', shortText: 'Main St', types: ['route'] },
            {
              longText: 'Montreal',
              shortText: 'Montreal',
              types: ['locality'],
            },
            {
              longText: 'Quebec',
              shortText: 'QC',
              types: ['administrative_area_level_1'],
            },
            {
              longText: 'H1H 1H1',
              shortText: 'H1H 1H1',
              types: ['postal_code'],
            },
            { longText: 'Canada', shortText: 'CA', types: ['country'] },
          ],
          location: { latitude: 45.5, longitude: -73.5 },
        }),
        { status: 200 },
      ),
    );

    const response = await service.validate({
      suggestionId: 'place-1',
      sessionToken: 'session-1',
    });

    expect(response.verified).toBe(true);
    expect(response.status).toBe('verified');
    expect(response.normalizedAddress).toEqual({
      formattedAddress: '123 Main St, Montreal, QC H1H 1H1, Canada',
      streetAddress: '123 Main St',
      city: 'Montreal',
      province: 'QC',
      postalCode: 'H1H 1H1',
      countryCode: 'CA',
      latitude: 45.5,
      longitude: -73.5,
    });
    expect(response.usage.counts.placeDetailsRequests).toBe(1);
  });

  it('counts failed place-details attempts against the cap', async () => {
    process.env.ADDRESS_DETAILS_CAP_MONTHLY = '1';
    service = new AddressesService(
      repository as unknown as AddressesUsageRepository,
    );
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response('provider unavailable', { status: 503 }));

    const first = await service.validate({ suggestionId: 'place-1' });
    const second = await service.validate({ suggestionId: 'place-2' });

    expect(first.status).toBe('provider_error');
    expect(first.usage.counts.placeDetailsRequests).toBe(1);
    expect(second.status).toBe('quota_reached');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

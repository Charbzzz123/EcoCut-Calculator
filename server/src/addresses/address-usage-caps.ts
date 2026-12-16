import type { AddressUsageCaps } from './addresses.types';

function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function readAddressUsageCaps(): AddressUsageCaps {
  return {
    autocompleteRequests: readPositiveIntEnv(
      'ADDRESS_AUTOCOMPLETE_CAP_MONTHLY',
      1000,
    ),
    placeDetailsRequests: readPositiveIntEnv(
      'ADDRESS_DETAILS_CAP_MONTHLY',
      1000,
    ),
  };
}

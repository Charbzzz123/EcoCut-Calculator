import type { AddressUsageSnapshot } from '@shared/domain/address/address-lookup.service.js';

const GOOGLE_USAGE_PRICING = {
  autocomplete: { freeMonthlyRequests: 10_000, usdPerThousand: 2.83 },
  placeDetails: { freeMonthlyRequests: 10_000, usdPerThousand: 5 },
} as const;

export interface AddressUsageMetricView {
  readonly id: 'autocomplete' | 'place-details';
  readonly label: string;
  readonly description: string;
  readonly used: number;
  readonly cap: number;
  readonly percent: number;
  readonly status: 'within' | 'warning' | 'critical' | 'paused';
}

export interface AddressUsageCostEstimate {
  readonly lowUsd: number;
  readonly highUsd: number;
}

export function buildAddressUsageMetricViews(
  usage: AddressUsageSnapshot,
): AddressUsageMetricView[] {
  const metrics: Omit<AddressUsageMetricView, 'percent' | 'status'>[] = [
    {
      id: 'autocomplete',
      label: 'Address searches',
      description: 'Search request attempts sent while typing an address.',
      used: usage.counts.autocompleteRequests,
      cap: usage.caps.autocompleteRequests,
    },
    {
      id: 'place-details',
      label: 'Address details checks',
      description: 'Verification request attempts sent after an address is selected.',
      used: usage.counts.placeDetailsRequests,
      cap: usage.caps.placeDetailsRequests,
    },
  ];

  return metrics.map((metric) => {
    const percent = metric.cap > 0 ? Math.min(100, (metric.used / metric.cap) * 100) : 100;
    return {
      ...metric,
      percent,
      status:
        percent >= 100
          ? 'paused'
          : percent >= 90
            ? 'critical'
            : percent >= 75
              ? 'warning'
              : 'within',
    };
  });
}

export function estimateAddressUsageCost(
  usage: AddressUsageSnapshot,
): AddressUsageCostEstimate {
  const lowUsd =
    (Math.max(
      0,
      usage.counts.autocompleteRequests -
        GOOGLE_USAGE_PRICING.autocomplete.freeMonthlyRequests,
    ) *
      GOOGLE_USAGE_PRICING.autocomplete.usdPerThousand +
      Math.max(
        0,
        usage.counts.placeDetailsRequests -
          GOOGLE_USAGE_PRICING.placeDetails.freeMonthlyRequests,
      ) *
        GOOGLE_USAGE_PRICING.placeDetails.usdPerThousand) /
    1_000;
  const highUsd =
    (usage.counts.autocompleteRequests *
      GOOGLE_USAGE_PRICING.autocomplete.usdPerThousand +
      usage.counts.placeDetailsRequests * GOOGLE_USAGE_PRICING.placeDetails.usdPerThousand) /
    1_000;

  return { lowUsd, highUsd };
}

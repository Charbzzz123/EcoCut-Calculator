import type { AddressUsageCaps, AddressUsageCounts } from './addresses.types';

export function addressUsageAlerts(
  counts: AddressUsageCounts,
  caps: AddressUsageCaps,
) {
  return (['autocompleteRequests', 'placeDetailsRequests'] as const).map(
    (metric) => {
      const count = counts[metric];
      const cap = caps[metric];
      const level =
        count >= cap
          ? 'stopped'
          : count >= cap * 0.9
            ? 'critical'
            : count >= cap * 0.75
              ? 'warning'
              : 'normal';
      return { metric, count, cap, level };
    },
  );
}

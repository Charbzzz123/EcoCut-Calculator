import type { AddressUsageSnapshot } from '@shared/domain/address/address-lookup.service.js';
import {
  buildAddressUsageMetricViews,
  estimateAddressUsageCost,
} from './address-usage-estimate.js';

describe('address usage finance calculations', () => {
  it('clamps usage bars and labels each metric at the right thresholds', () => {
    const views = buildAddressUsageMetricViews(
      usageSnapshot({
        autocompleteRequests: 900,
        placeDetailsRequests: 1_200,
      }),
    );

    expect(views.map(({ percent, status }) => ({ percent, status }))).toEqual([
      { percent: 90, status: 'critical' },
      { percent: 100, status: 'paused' },
    ]);
  });

  it('marks exactly 75 percent as a warning', () => {
    const views = buildAddressUsageMetricViews(
      usageSnapshot({
        autocompleteRequests: 750,
        placeDetailsRequests: 0,
      }),
    );

    expect(views[0]).toMatchObject({ percent: 75, status: 'warning' });
  });

  it('handles a zero cap without producing a broken progress value', () => {
    const views = buildAddressUsageMetricViews(
      usageSnapshot({
        autocompleteRequests: 0,
        placeDetailsRequests: 0,
      }, {
        autocompleteRequests: 0,
        placeDetailsRequests: 1000,
      }),
    );

    expect(views[0]).toMatchObject({ percent: 100, status: 'paused' });
  });

  it('shows the app-only cost range around shared free usage', () => {
    const estimate = estimateAddressUsageCost(
      usageSnapshot({
        autocompleteRequests: 1000,
        placeDetailsRequests: 1000,
      }),
    );

    expect(estimate.lowUsd).toBe(0);
    expect(estimate.highUsd).toBeCloseTo(7.83, 2);
  });

  it('only estimates overage above the published free allowance at the low end', () => {
    const estimate = estimateAddressUsageCost(
      usageSnapshot({
        autocompleteRequests: 11_000,
        placeDetailsRequests: 12_000,
      }),
    );

    expect(estimate.lowUsd).toBeCloseTo(12.83, 2);
  });
});

function usageSnapshot(
  counts: AddressUsageSnapshot['counts'],
  caps: AddressUsageSnapshot['caps'] = {
    autocompleteRequests: 1000,
    placeDetailsRequests: 1000,
  },
): AddressUsageSnapshot {
  return {
    monthKey: '2026-12',
    counts,
    caps,
    thresholds: {
      warn75Reached: false,
      warn90Reached: false,
      hardStopReached: false,
    },
  };
}

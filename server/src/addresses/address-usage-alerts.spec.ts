import { addressUsageAlerts } from './address-usage-alerts';

describe('address usage alerts', () => {
  it.each([
    [74, 'normal'],
    [75, 'warning'],
    [89, 'warning'],
    [90, 'critical'],
    [99, 'critical'],
    [100, 'stopped'],
    [101, 'stopped'],
  ])('classifies %i requests against a cap of 100', (count, level) => {
    const alerts = addressUsageAlerts(
      { autocompleteRequests: count, placeDetailsRequests: 0 },
      { autocompleteRequests: 100, placeDetailsRequests: 100 },
    );
    expect(alerts[0]).toEqual({
      metric: 'autocompleteRequests',
      count,
      cap: 100,
      level,
    });
    expect(alerts[1].level).toBe('normal');
  });
});

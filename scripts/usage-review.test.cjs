const { test } = require('node:test');
const assert = require('node:assert/strict');
const { reviewUsage } = require('./usage-review.cjs');

const now = '2027-01-15T12:00:00Z';
const reading = {
  provider: 'Places',
  observedAt: '2027-01-15T11:00:00Z',
  resetAt: '2027-02-01T00:00:00Z',
  used: 75,
  allowance: 100,
  estimatedCents: 125,
  billedCents: null,
  currency: 'CAD',
  hardStopVerified: false,
};

test('reports thresholds and separates estimates, bills and hard stops', () => {
  for (const [used, level] of [
    [0, 'normal'],
    [75, 'warning'],
    [90, 'critical'],
    [100, 'limit reached'],
  ]) {
    const result = reviewUsage([{ ...reading, used }], now);
    assert.equal(result.length, 5);
    const places = result.find((entry) => entry.provider === 'Places');
    assert.equal(places.level, level);
    assert.equal(places.estimatedCents, 125);
    assert.equal(places.billedCents, null);
    assert.equal(places.hardStopVerified, false);
    assert.equal(result[0].level, 'unknown');
  }
});

test('expired and missing measurements remain unknown', () => {
  assert.equal(reviewUsage([{ ...reading, used: null }], now)[4].level, 'unknown');
  const expired = reviewUsage([reading], '2027-02-01T00:00:00Z')[4];
  assert.equal(expired.level, 'unknown');
  assert.equal(expired.used, null);
  assert.equal(expired.estimatedCents, null);
  const stale = reviewUsage([reading], '2027-01-17T12:00:00Z')[4];
  assert.equal(stale.level, 'unknown');
  assert.equal(stale.hardStopVerified, null);
});

test('rejects malformed, duplicate and future evidence', () => {
  for (const bad of [
    { used: -1 },
    { allowance: 0 },
    { billedCents: 1.5 },
    { currency: 'unknown' },
    { observedAt: '2027-02-30T00:00:00Z' },
    { observedAt: '2027-01-16T00:00:00Z' },
    { resetAt: reading.observedAt },
    { hardStopVerified: 'yes' },
  ])
    assert.throws(() => reviewUsage([{ ...reading, ...bad }], now));
  assert.throws(() => reviewUsage([reading, reading], now));
  assert.throws(() => reviewUsage([], 'invalid'));
});

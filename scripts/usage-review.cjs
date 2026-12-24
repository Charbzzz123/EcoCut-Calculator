const fs = require('node:fs');

const providers = ['Azure/Entra', 'Cloud Run', 'Neon', 'Quo', 'Places'];
const timestamp = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().replace('.000Z', 'Z') === value.replace('.000Z', 'Z');
const integer = (value) => Number.isSafeInteger(value) && value >= 0;

function reviewUsage(readings, now) {
  if (!Array.isArray(readings) || !timestamp(now))
    throw new Error('Invalid readings or review time');
  const seen = new Set();
  const result = [];
  for (const reading of readings) {
    if (!reading || !providers.includes(reading.provider) || seen.has(reading.provider))
      throw new Error('Unknown or duplicate provider');
    seen.add(reading.provider);
    const {
      provider,
      observedAt,
      resetAt,
      used,
      allowance,
      estimatedCents,
      billedCents,
      currency,
      hardStopVerified,
    } = reading;
    if (
      !timestamp(observedAt) ||
      !timestamp(resetAt) ||
      Date.parse(observedAt) > Date.parse(now) ||
      Date.parse(resetAt) <= Date.parse(observedAt) ||
      (used != null && !integer(used)) ||
      (allowance != null && (!integer(allowance) || allowance === 0)) ||
      (estimatedCents != null && !integer(estimatedCents)) ||
      (billedCents != null && !integer(billedCents)) ||
      ((currency != null || estimatedCents != null || billedCents != null) &&
        !['CAD', 'USD', 'EUR'].includes(currency)) ||
      (hardStopVerified != null && typeof hardStopVerified !== 'boolean')
    )
      throw new Error('Invalid reading for ' + provider);
    const expired = Date.parse(now) >= Date.parse(resetAt);
    const stale = Date.parse(now) - Date.parse(observedAt) > 24 * 60 * 60 * 1000;
    const unavailable = expired || stale;
    const level =
      unavailable || used == null || allowance == null
        ? 'unknown'
        : used >= allowance
          ? 'limit reached'
          : used / allowance >= 0.9
            ? 'critical'
            : used / allowance >= 0.75
              ? 'warning'
              : 'normal';
    result.push({
      provider,
      observedAt,
      resetAt,
      level,
      used: unavailable ? null : (used ?? null),
      allowance: allowance ?? null,
      estimatedCents: unavailable ? null : (estimatedCents ?? null),
      billedCents: unavailable ? null : (billedCents ?? null),
      currency: currency ?? null,
      hardStopVerified: unavailable ? null : (hardStopVerified ?? null),
    });
  }
  for (const provider of providers)
    if (!seen.has(provider))
      result.push({
        provider,
        level: 'unknown',
        used: null,
        allowance: null,
        estimatedCents: null,
        billedCents: null,
        currency: null,
        hardStopVerified: null,
      });
  return result.sort((a, b) => providers.indexOf(a.provider) - providers.indexOf(b.provider));
}

if (require.main === module) {
  try {
    const [file, now] = process.argv.slice(2);
    if (!file || !now)
      throw new Error('Usage: node scripts/usage-review.cjs <readings.json> <UTC timestamp>');
    process.stdout.write(
      JSON.stringify(reviewUsage(JSON.parse(fs.readFileSync(file, 'utf8')), now), null, 2) + '\n',
    );
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { reviewUsage };

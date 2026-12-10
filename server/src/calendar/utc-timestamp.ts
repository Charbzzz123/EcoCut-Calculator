const utcTimestamp =
  /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

export function parseUtcTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !utcTimestamp.test(value)) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;

  const iso = date.toISOString();
  return value === iso || value === iso.replace('.000Z', 'Z') ? iso : null;
}

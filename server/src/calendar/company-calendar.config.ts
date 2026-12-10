import type { CalendarConfig } from './calendar.config';

const companyUuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function loadCompanyCalendarConfigs(
  raw: string | undefined,
): Map<string, CalendarConfig> {
  const configs = new Map<string, CalendarConfig>();
  if (!raw?.trim()) return configs;
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed))
    throw new Error('Invalid company calendar configuration.');

  const calendars = new Set<string>();
  for (const [companyId, config] of Object.entries(parsed)) {
    if (
      !companyUuid.test(companyId) ||
      !isRecord(config) ||
      !isRecord(config.credentials)
    ) {
      throw new Error('Invalid company calendar configuration.');
    }
    const {
      calendarId,
      credentials: { client_email, private_key },
    } = config;
    if (
      typeof calendarId !== 'string' ||
      !calendarId.trim() ||
      typeof client_email !== 'string' ||
      !client_email.trim() ||
      typeof private_key !== 'string' ||
      !private_key.trim()
    ) {
      throw new Error('Invalid company calendar configuration.');
    }
    const companyKey = companyId.toLowerCase();
    const calendarKey = calendarId.trim().toLowerCase();
    if (
      configs.has(companyKey) ||
      calendars.has(calendarKey) ||
      calendarKey === 'primary'
    ) {
      throw new Error('Company calendars require distinct explicit IDs.');
    }
    calendars.add(calendarKey);
    configs.set(companyKey, {
      calendarId: calendarId.trim(),
      credentials: { client_email: client_email.trim(), private_key },
    });
  }
  return configs;
}

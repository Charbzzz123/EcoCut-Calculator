import { BadRequestException } from '@nestjs/common';
import { parseUtcTimestamp } from './utc-timestamp';

const maxRangeMs = 62 * 24 * 60 * 60 * 1000;

export interface CalendarRange {
  timeMin: string;
  timeMax: string;
}

export function parseCalendarRange(
  rawMin: unknown,
  rawMax: unknown,
): CalendarRange {
  const timeMin = parseUtcTimestamp(rawMin);
  const timeMax = parseUtcTimestamp(rawMax);
  if (!timeMin || !timeMax) {
    throw new BadRequestException(
      'Provide valid UTC timeMin and timeMax timestamps.',
    );
  }
  const duration = Date.parse(timeMax) - Date.parse(timeMin);
  if (duration <= 0 || duration > maxRangeMs) {
    throw new BadRequestException(
      'Choose an increasing time range of up to 62 days.',
    );
  }
  return { timeMin, timeMax };
}

import { BadRequestException } from '@nestjs/common';
import { parseUtcTimestamp } from '../../calendar/utc-timestamp';

export function parseLocalBooking(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Provide a booking with start and end.');
  }
  const record = body as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== 'start' && key !== 'end')) {
    throw new BadRequestException('Unexpected field in local booking.');
  }
  const start = parseUtcTimestamp(record.start);
  const end = parseUtcTimestamp(record.end);
  if (!start || !end || start >= end) {
    throw new BadRequestException(
      'Provide valid UTC start and end timestamps in increasing order.',
    );
  }
  return { start, end };
}

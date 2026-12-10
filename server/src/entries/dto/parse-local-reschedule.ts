import { BadRequestException } from '@nestjs/common';
import { parseLocalBooking } from './parse-local-booking';
import { parseBookingRevision } from './parse-booking-revision';

export function parseLocalReschedule(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException(
      'Provide the current booking revision and new times.',
    );
  }
  const { expectedRevision, ...window } = body as Record<string, unknown>;
  return {
    expectedRevision: parseBookingRevision(expectedRevision),
    booking: parseLocalBooking(window),
  };
}

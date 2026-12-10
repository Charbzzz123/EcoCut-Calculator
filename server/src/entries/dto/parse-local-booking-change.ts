import { BadRequestException } from '@nestjs/common';
import { parseLocalBooking } from './parse-local-booking';
import { parseBookingRevision } from './parse-booking-revision';

export function parseLocalBookingChange(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException(
      'Provide the current booking revision and booking times.',
    );
  }
  const { expectedRevision, ...window } = body as Record<string, unknown>;
  return {
    expectedRevision: parseBookingRevision(expectedRevision),
    booking: parseLocalBooking(window),
  };
}

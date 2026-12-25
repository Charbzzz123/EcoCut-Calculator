import { BadRequestException } from '@nestjs/common';
import { parseLocalBooking } from './parse-local-booking';
import { parseBookingRevision } from './parse-booking-revision';

export function parseLocalBookingChange(body: unknown, moving = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException(
      'Provide the current booking revision and booking times.',
    );
  }
  const { expectedRevision, reviewedStart, ...window } = body as Record<
    string,
    unknown
  >;
  if (
    reviewedStart !== undefined &&
    (!moving ||
      typeof reviewedStart !== 'string' ||
      !Number.isFinite(Date.parse(reviewedStart)))
  ) {
    throw new BadRequestException('Review the previous start time.');
  }
  return {
    ...(typeof reviewedStart === 'string' ? { reviewedStart } : {}),
    expectedRevision: parseBookingRevision(expectedRevision),
    booking: parseLocalBooking(window),
  };
}

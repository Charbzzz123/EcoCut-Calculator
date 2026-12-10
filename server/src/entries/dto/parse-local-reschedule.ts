import { BadRequestException } from '@nestjs/common';
import { parseLocalBooking } from './parse-local-booking';

export function parseLocalReschedule(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException(
      'Provide the current booking revision and new times.',
    );
  }
  const { expectedRevision, ...window } = body as Record<string, unknown>;
  if (
    typeof expectedRevision !== 'string' ||
    !/^(0|[1-9][0-9]{0,18})$/.test(expectedRevision) ||
    BigInt(expectedRevision) > 9223372036854775807n
  ) {
    throw new BadRequestException('Provide a valid booking revision.');
  }
  return { expectedRevision, booking: parseLocalBooking(window) };
}

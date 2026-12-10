import { BadRequestException } from '@nestjs/common';

const maxRevision = 9223372036854775807n;

export function parseBookingRevision(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^(0|[1-9][0-9]{0,18})$/.test(value) ||
    BigInt(value) > maxRevision
  ) {
    throw new BadRequestException('Provide a valid booking revision.');
  }
  return value;
}

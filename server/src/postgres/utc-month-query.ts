import { BadRequestException } from '@nestjs/common';

export function parseUtcMonthQuery(raw: unknown): string {
  if (raw === undefined) return new Date().toISOString().slice(0, 7);
  if (
    typeof raw !== 'string' ||
    raw.length !== 7 ||
    !/^[1-9][0-9]{3}-(0[1-9]|1[0-2])$/.test(raw)
  ) {
    throw new BadRequestException('Provide a month in YYYY-MM format.');
  }
  return raw;
}

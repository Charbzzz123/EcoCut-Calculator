import { BadRequestException } from '@nestjs/common';

export function parsePageQuery(rawLimit: unknown, after: unknown) {
  const limit =
    rawLimit === undefined
      ? 50
      : typeof rawLimit === 'string' && /^[0-9]+$/.test(rawLimit)
        ? Number(rawLimit)
        : NaN;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new BadRequestException('Limit must be an integer from 1 to 100.');
  }
  if (
    after !== undefined &&
    (typeof after !== 'string' || !after || after.includes('\0'))
  ) {
    throw new BadRequestException('Invalid cursor.');
  }
  return { limit, after: after ?? null };
}

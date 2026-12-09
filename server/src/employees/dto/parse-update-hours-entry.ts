import { BadRequestException } from '@nestjs/common';
import type { UpdateHoursEntryDto } from './update-hours-entry.dto';

const textFields = [
  'workDate',
  'siteLabel',
  'jobEntryId',
  'correctionNote',
] as const satisfies readonly (keyof UpdateHoursEntryDto)[];

export function parseUpdateHoursEntry(body: unknown): UpdateHoursEntryDto {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Provide a manual hours update.');
  }
  const fields = Object.entries(body);
  if (
    !fields.length ||
    fields.some(([key, value]) => {
      if (key === 'hours')
        return typeof value !== 'number' || !Number.isFinite(value);
      if (key === 'jobEntryId' && value === null) return false;
      return (
        !textFields.some((field) => field === key) ||
        typeof value !== 'string' ||
        value.includes('\0')
      );
    })
  ) {
    throw new BadRequestException('Invalid manual hours fields.');
  }
  return Object.fromEntries(fields);
}

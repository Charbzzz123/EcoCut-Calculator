import { BadRequestException } from '@nestjs/common';
import type { CreateHoursEntryDto } from './create-hours-entry.dto';

function isText(value: unknown): value is string {
  return typeof value === 'string' && !value.includes('\0');
}

export function parseCreateHoursEntry(body: unknown): CreateHoursEntryDto {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Provide a manual hours entry.');
  }
  const { employeeId, workDate, hours, siteLabel, jobEntryId, correctionNote } =
    body as Record<string, unknown>;
  if (
    !isText(employeeId) ||
    !employeeId.trim() ||
    !isText(workDate) ||
    typeof hours !== 'number' ||
    !Number.isFinite(hours) ||
    (siteLabel !== undefined && !isText(siteLabel)) ||
    (jobEntryId !== undefined && !isText(jobEntryId)) ||
    (correctionNote !== undefined && !isText(correctionNote))
  ) {
    throw new BadRequestException('Invalid manual hours fields.');
  }
  return {
    employeeId: employeeId.trim(),
    workDate,
    hours,
    siteLabel,
    jobEntryId,
    correctionNote,
  };
}

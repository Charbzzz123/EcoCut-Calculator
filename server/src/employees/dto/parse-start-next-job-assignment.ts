import { BadRequestException } from '@nestjs/common';
import { parseBookingRevision } from '../../entries/dto/parse-booking-revision';
import type { EmployeeContinuityCategory } from '../employees.types';
import type { CreateStartNextJobAssignmentDto } from './create-start-next-job-assignment.dto';

const continuityCategories = new Set<string>([
  'issue_return',
  'touch_up',
  'client_change',
  'weather_delay',
  'access_issue',
  'other',
] satisfies EmployeeContinuityCategory[]);

function isText(value: unknown): value is string {
  return typeof value === 'string' && !value.includes('\0');
}

function isOptionalText(value: unknown): value is string | null | undefined {
  return value == null || isText(value);
}

function isOptionalCategory(
  value: unknown,
): value is EmployeeContinuityCategory | null | undefined {
  return (
    value == null ||
    (typeof value === 'string' && continuityCategories.has(value))
  );
}

export function parseStartNextJobAssignment(
  body: unknown,
): CreateStartNextJobAssignmentDto {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Provide an assignment.');
  }
  const {
    jobLabel,
    address,
    scheduledStart,
    scheduledEnd,
    employeeIds,
    startImmediately,
    expectedBookingRevision,
    confirmEarlyStart,
    jobEntryId,
    continuityCategory,
    continuityReason,
  } = body as Record<string, unknown>;
  if (
    !isText(jobLabel) ||
    !isText(address) ||
    !isText(scheduledStart) ||
    !isText(scheduledEnd) ||
    !Array.isArray(employeeIds) ||
    !employeeIds.every(isText) ||
    (startImmediately !== undefined && typeof startImmediately !== 'boolean') ||
    (confirmEarlyStart !== undefined &&
      (typeof confirmEarlyStart !== 'boolean' ||
        expectedBookingRevision === undefined)) ||
    (expectedBookingRevision !== undefined &&
      (!startImmediately || !isText(jobEntryId) || !jobEntryId.trim())) ||
    !isOptionalText(jobEntryId) ||
    !isOptionalCategory(continuityCategory) ||
    !isOptionalText(continuityReason)
  ) {
    throw new BadRequestException('Invalid assignment fields.');
  }
  return {
    jobLabel,
    address,
    scheduledStart,
    scheduledEnd,
    employeeIds,
    startImmediately,
    expectedBookingRevision:
      expectedBookingRevision === undefined
        ? undefined
        : parseBookingRevision(expectedBookingRevision),
    confirmEarlyStart,
    jobEntryId,
    continuityCategory,
    continuityReason,
  };
}

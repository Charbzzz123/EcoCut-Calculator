import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { CreateEmployeeDto } from './dto/create-employee.dto';
import type { UpdateEmployeeDto } from './dto/update-employee.dto';
import type { EmployeeProfileRecord } from './employees.types';

const digitsOnly = (value: string): string => value.replace(/\D/g, '');
const normalizeText = (value: string): string => value.trim().toLowerCase();
const normalizeName = (firstName: string, lastName: string): string =>
  `${normalizeText(firstName)}|${normalizeText(lastName)}`;
const formatFullName = (firstName: string, lastName: string): string =>
  `${firstName.trim()} ${lastName.trim()}`.trim();
const phonePattern = /^\(\d{3}\)\s\d{3}-\d{4}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function requireRosterEmployee(
  roster: readonly EmployeeProfileRecord[],
  employeeId: string,
): EmployeeProfileRecord {
  const existing = roster.find((employee) => employee.id === employeeId);
  if (!existing) {
    throw new NotFoundException(`Employee "${employeeId}" not found.`);
  }
  return existing;
}

export function createRosterProfile(
  roster: readonly EmployeeProfileRecord[],
  payload: CreateEmployeeDto,
): EmployeeProfileRecord {
  const draft = normalizeProfileDraft(payload);
  validateProfileDraft(draft);
  assertNoDuplicateProfile(roster, draft);

  return {
    id: `emp-${randomUUID()}`,
    firstName: draft.firstName,
    lastName: draft.lastName,
    fullName: formatFullName(draft.firstName, draft.lastName),
    phone: draft.phone,
    email: draft.email ?? null,
    role: draft.role,
    hourlyRate: draft.hourlyRate,
    notes: draft.notes ?? '',
    status: 'active',
    lastActivityAt: null,
  };
}

export function updateRosterProfile(
  roster: readonly EmployeeProfileRecord[],
  employeeId: string,
  payload: UpdateEmployeeDto,
): EmployeeProfileRecord {
  const existing = requireRosterEmployee(roster, employeeId);
  const draft = normalizeProfileDraft({
    firstName: payload.firstName ?? existing.firstName ?? '',
    lastName: payload.lastName ?? existing.lastName ?? '',
    phone: payload.phone ?? existing.phone ?? '',
    email: payload.email ?? existing.email ?? undefined,
    role: payload.role ?? existing.role ?? '',
    hourlyRate: payload.hourlyRate ?? existing.hourlyRate,
    notes: payload.notes ?? existing.notes,
  });

  validateProfileDraft(draft);
  assertNoDuplicateProfile(roster, draft, employeeId);

  return {
    ...existing,
    firstName: draft.firstName,
    lastName: draft.lastName,
    fullName: formatFullName(draft.firstName, draft.lastName),
    phone: draft.phone,
    email: draft.email ?? null,
    role: draft.role,
    hourlyRate: draft.hourlyRate,
    notes: draft.notes ?? '',
  };
}

function normalizeProfileDraft(payload: CreateEmployeeDto): CreateEmployeeDto {
  return {
    firstName: payload.firstName.trim(),
    lastName: payload.lastName.trim(),
    phone: payload.phone.trim(),
    email: payload.email?.trim() ?? undefined,
    role: payload.role.trim(),
    hourlyRate: Number(payload.hourlyRate),
    notes: payload.notes?.trim() ?? '',
  };
}

function validateProfileDraft(payload: CreateEmployeeDto): void {
  const missingFields: string[] = [];
  if (!payload.firstName) {
    missingFields.push('firstName');
  }
  if (!payload.lastName) {
    missingFields.push('lastName');
  }
  if (!payload.phone) {
    missingFields.push('phone');
  }
  if (!payload.role) {
    missingFields.push('role');
  }
  if (!Number.isFinite(payload.hourlyRate)) {
    missingFields.push('hourlyRate');
  }
  if (missingFields.length) {
    throw new BadRequestException(
      `Missing required employee fields: ${missingFields.join(', ')}`,
    );
  }
  if (!phonePattern.test(payload.phone)) {
    throw new BadRequestException('Phone must use format "(###) ###-####".');
  }
  if (payload.email && !emailPattern.test(payload.email)) {
    throw new BadRequestException('Email must be a valid address.');
  }
  if (payload.hourlyRate <= 0) {
    throw new BadRequestException('Hourly rate must be greater than 0.');
  }
}

function assertNoDuplicateProfile(
  roster: readonly EmployeeProfileRecord[],
  payload: CreateEmployeeDto,
  ignoreEmployeeId?: string,
): void {
  const targetEmail = normalizeText(payload.email ?? '');
  const targetName = normalizeName(payload.firstName, payload.lastName);
  const targetPhoneDigits = digitsOnly(payload.phone);

  const duplicate = roster.find((employee) => {
    if (ignoreEmployeeId && employee.id === ignoreEmployeeId) {
      return false;
    }
    const emailMatch =
      Boolean(targetEmail) &&
      normalizeText(employee.email ?? '') === targetEmail;
    const namePhoneMatch =
      Boolean(targetPhoneDigits) &&
      digitsOnly(employee.phone ?? '') === targetPhoneDigits &&
      normalizeName(employee.firstName ?? '', employee.lastName ?? '') ===
        targetName;
    return emailMatch || namePhoneMatch;
  });
  if (duplicate) {
    throw new ConflictException(
      `Duplicate employee detected: ${duplicate.fullName}.`,
    );
  }
}

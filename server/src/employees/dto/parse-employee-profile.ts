import { BadRequestException } from '@nestjs/common';
import type { CreateEmployeeDto } from './create-employee.dto';
import type { UpdateEmployeeDto } from './update-employee.dto';

const textFields = [
  'firstName',
  'lastName',
  'phone',
  'email',
  'role',
  'notes',
] as const satisfies readonly (keyof UpdateEmployeeDto)[];

export function parseEmployeeProfilePatch(body: unknown): UpdateEmployeeDto {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Provide employee profile fields.');
  }
  const fields = Object.entries(body);
  if (
    fields.length === 0 ||
    fields.some(([key, value]) =>
      key === 'hourlyRate'
        ? typeof value !== 'number' || !Number.isFinite(value)
        : !textFields.some((field) => field === key) ||
          typeof value !== 'string' ||
          value.includes('\0'),
    )
  ) {
    throw new BadRequestException('Invalid employee profile fields.');
  }
  return Object.fromEntries(fields);
}

export function parseNewEmployeeProfile(body: unknown): CreateEmployeeDto {
  const { firstName, lastName, phone, role, hourlyRate, email, notes } =
    parseEmployeeProfilePatch(body);
  if (
    firstName === undefined ||
    lastName === undefined ||
    phone === undefined ||
    role === undefined ||
    hourlyRate === undefined
  ) {
    throw new BadRequestException(
      'First name, last name, phone, role, and hourly rate are required.',
    );
  }
  return { firstName, lastName, phone, role, hourlyRate, email, notes };
}

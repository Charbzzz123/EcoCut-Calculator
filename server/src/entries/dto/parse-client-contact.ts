import { BadRequestException } from '@nestjs/common';
import type { EntryFormDto } from './create-entry.dto';

const fieldLimits = {
  firstName: 120,
  lastName: 120,
  address: 512,
  phone: 64,
  email: 254,
};
type ContactField = keyof typeof fieldLimits;
export type ClientContact = Pick<EntryFormDto, ContactField>;

function parseContact(body: unknown, forEdit: boolean): Partial<ClientContact> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Provide a contact object.');
  }
  const fields = Object.entries(body);
  if (forEdit && !fields.length)
    throw new BadRequestException('Provide a contact field.');

  const patch: Partial<ClientContact> = {};
  for (const [name, raw] of fields) {
    if (!Object.hasOwn(fieldLimits, name)) {
      throw new BadRequestException('Unexpected contact field.');
    }
    const field = name as ContactField;
    if (typeof raw !== 'string' || /[\p{Cc}\p{Surrogate}]/u.test(raw)) {
      throw new BadRequestException('Invalid contact value.');
    }
    const value = raw.trim();
    if (
      value.length > fieldLimits[field] ||
      (forEdit && (field === 'firstName' || field === 'lastName') && !value) ||
      (field === 'email' && value && !/^[^\s@]+@[^\s@]+$/.test(value)) ||
      (field === 'phone' && value && !/\d/.test(value))
    ) {
      throw new BadRequestException('Invalid contact value.');
    }
    patch[field] = value;
  }
  return patch;
}

export function parseClientContactPatch(body: unknown): Partial<ClientContact> {
  return parseContact(body, true);
}

export function parseClientContactMatch(body: unknown) {
  return clientContactMatch(parseContact(body, false));
}

export function clientContactMatch({
  firstName,
  lastName,
  phone,
  address,
  email,
}: Partial<ClientContact>) {
  return {
    name: firstName && lastName ? firstName + ' ' + lastName : null,
    hasName: Boolean(firstName || lastName),
    phone: phone?.replace(/\D/g, '') || null,
    address: address || null,
    email: email || null,
  };
}

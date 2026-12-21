import { BadRequestException } from '@nestjs/common';

export function parseClientSearch(raw: unknown) {
  if (raw === undefined) return { term: null, digits: null };
  if (
    typeof raw !== 'string' ||
    raw.length > 256 ||
    /[\p{Cc}\p{Surrogate}]/u.test(raw)
  ) {
    throw new BadRequestException(
      'Specify one client search term of up to 256 characters.',
    );
  }

  const term = raw.trim();
  const digits = term.replace(/\D/g, '');
  return {
    term: term || null,
    digits: digits.length >= 3 ? digits : null,
  };
}

export function parseClientFilters(
  relationship: unknown,
  open: unknown,
  schedule: unknown,
  service: unknown,
) {
  if (
    relationship !== undefined &&
    (typeof relationship !== 'string' ||
      !['lead', 'customer', 'inactive'].includes(relationship))
  )
    throw new BadRequestException('Invalid relationship filter.');
  if (
    (open !== undefined && open !== '1') ||
    (schedule !== undefined && schedule !== '1')
  )
    throw new BadRequestException('Invalid opportunity filter.');
  if (
    service !== undefined &&
    (typeof service !== 'string' ||
      service.length > 100 ||
      /[\p{Cc}\p{Surrogate}]/u.test(service))
  )
    throw new BadRequestException('Invalid service filter.');
  return {
    relationship: relationship as 'lead' | 'customer' | 'inactive' | undefined,
    open: open === '1',
    schedule: schedule === '1',
    service: typeof service === 'string' ? service.trim() || null : null,
  };
}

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

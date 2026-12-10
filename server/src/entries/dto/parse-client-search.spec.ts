import { BadRequestException } from '@nestjs/common';
import { parseClientSearch } from './parse-client-search';

describe('parseClientSearch', () => {
  it('treats an omitted or blank term as an unfiltered request', () => {
    for (const raw of [undefined, '   ']) {
      expect(parseClientSearch(raw)).toEqual({ term: null, digits: null });
    }
  });

  it('preserves literal text and enables punctuation-insensitive matching for at least three digits', () => {
    expect(parseClientSearch('  A_% 01  ')).toEqual({
      term: 'A_% 01',
      digits: null,
    });
    expect(parseClientSearch('  (514) 555-0102  ')).toEqual({
      term: '(514) 555-0102',
      digits: '5145550102',
    });
  });

  it('rejects repeated terms, malformed text and overlong values', () => {
    for (const raw of [
      ['a', 'b'],
      { term: 'a' },
      'a\u0000b',
      '\ud800',
      'a'.repeat(257),
    ]) {
      expect(() => parseClientSearch(raw)).toThrow(BadRequestException);
    }
    expect(parseClientSearch('a'.repeat(256)).term).toHaveLength(256);
  });
});

import { BadRequestException } from '@nestjs/common';
import { parseBookingRevision } from './parse-booking-revision';

describe('parseBookingRevision', () => {
  it.each(['0', '9007199254740993', '9223372036854775807'])(
    'preserves the canonical decimal revision %s',
    (value) => expect(parseBookingRevision(value)).toBe(value),
  );

  it.each(
    [
      undefined,
      2,
      '00',
      ' 1',
      '-1',
      '1e1',
      '9223372036854775808',
      ['1', '2'],
    ].map((value) => [value]),
  )('rejects invalid revisions (%j)', (value) => {
    expect(() => parseBookingRevision(value)).toThrow(BadRequestException);
  });
});

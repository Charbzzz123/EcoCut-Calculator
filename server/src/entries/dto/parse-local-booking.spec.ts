import { BadRequestException } from '@nestjs/common';
import { parseLocalBooking } from './parse-local-booking';

const valid = {
  start: '2096-02-29T12:00:00Z',
  end: '2096-02-29T12:30:00.500Z',
};

describe('parseLocalBooking', () => {
  it('returns a canonical UTC window, including on a leap day', () => {
    expect(parseLocalBooking(valid)).toEqual({
      start: '2096-02-29T12:00:00.000Z',
      end: valid.end,
    });
  });

  it.each([
    null,
    [],
    { ...valid, eventId: 'unverified-provider-reference' },
    { ...valid, start: null },
    { ...valid, start: '2095-02-29T12:00:00Z' },
    { ...valid, start: '0000-01-01T12:00:00Z' },
    { ...valid, start: '2096-02-29T12:00:00-05:00' },
    { ...valid, start: '2096-02-29T12:00:00' },
    { ...valid, end: valid.start },
    { ...valid, end: '2096-02-29T11:59:59Z' },
  ])('rejects an invalid local booking (%j)', (body) => {
    expect(() => parseLocalBooking(body)).toThrow(BadRequestException);
  });
});

import { BadRequestException } from '@nestjs/common';
import { parseLocalBookingChange } from './parse-local-booking-change';

const window = {
  start: '2099-06-10T14:00:00Z',
  end: '2099-06-10T15:00:00Z',
};

describe('parseLocalBookingChange', () => {
  it('preserves a revision beyond JavaScript integer precision', () => {
    expect(
      parseLocalBookingChange({
        ...window,
        expectedRevision: '9007199254740993',
      }),
    ).toEqual({
      expectedRevision: '9007199254740993',
      booking: {
        start: '2099-06-10T14:00:00.000Z',
        end: '2099-06-10T15:00:00.000Z',
      },
    });
  });

  it.each([
    null,
    {},
    { expectedRevision: 1 },
    { expectedRevision: '-1' },
    { expectedRevision: '01' },
    { expectedRevision: '9223372036854775808' },
    { expectedRevision: '0', eventId: 'external' },
  ])('rejects invalid booking changes (%j)', (patch) => {
    expect(() =>
      parseLocalBookingChange(patch && { ...window, ...patch }),
    ).toThrow(BadRequestException);
  });
});

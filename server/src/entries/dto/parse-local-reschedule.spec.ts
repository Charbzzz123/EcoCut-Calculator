import { BadRequestException } from '@nestjs/common';
import { parseLocalReschedule } from './parse-local-reschedule';

const window = {
  start: '2099-06-10T14:00:00Z',
  end: '2099-06-10T15:00:00Z',
};

describe('parseLocalReschedule', () => {
  it('preserves a revision beyond JavaScript integer precision', () => {
    expect(
      parseLocalReschedule({ ...window, expectedRevision: '9007199254740993' }),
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
  ])('rejects invalid rescheduling input (%j)', (patch) => {
    expect(() =>
      parseLocalReschedule(patch && { ...window, ...patch }),
    ).toThrow(BadRequestException);
  });
});

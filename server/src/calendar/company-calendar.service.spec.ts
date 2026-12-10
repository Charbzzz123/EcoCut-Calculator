import {
  BadGatewayException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { google } from 'googleapis';
import { CompanyCalendarService } from './company-calendar.service';

const list = jest.fn();
const get = jest.fn();
const remove = jest.fn();

jest.mock('googleapis', () => ({
  google: {
    auth: { JWT: jest.fn(() => ({})) },
    calendar: jest.fn(() => ({ events: { list, get, delete: remove } })),
  },
}));

const cut = '00000000-0000-4000-8000-000000000001';
const air = '00000000-0000-4000-8000-00000000000a';
const times = {
  timeMin: '2026-12-01T00:00:00Z',
  timeMax: '2026-12-02T00:00:00Z',
};
const config = (calendarId: string) => ({
  calendarId,
  credentials: {
    client_email: calendarId + '@fixture.test',
    private_key: 'fixture-key',
  },
});

describe('CompanyCalendarService', () => {
  const variable = 'ECOGRAND_COMPANY_CALENDARS_JSON';
  const original = process.env[variable];

  afterEach(() => {
    if (original === undefined) delete process.env[variable];
    else process.env[variable] = original;
    jest.clearAllMocks();
  });

  it('uses the explicit calendar and credentials for each company', async () => {
    process.env[variable] = JSON.stringify({
      [cut]: config('cut-id'),
      [air]: config('air-id'),
    });
    list.mockResolvedValue({ data: { items: [] } });
    const service = new CompanyCalendarService();

    await service.listEvents(cut, times);
    await service.listEvents(air.toUpperCase(), times);
    expect(list).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ calendarId: 'cut-id' }),
    );
    expect(list).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ calendarId: 'air-id' }),
    );
    expect(google.auth.JWT).toHaveBeenNthCalledWith(2, {
      email: 'air-id@fixture.test',
      key: 'fixture-key',
      scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    });
  });

  it.each([
    undefined,
    '{',
    JSON.stringify({ [air]: config('primary') }),
    JSON.stringify({ [cut]: config('same'), [air]: config(' SAME ') }),
    JSON.stringify({ [air]: config('air-id') }),
  ])('fails closed without a valid company calendar', async (raw) => {
    if (raw === undefined) delete process.env[variable];
    else process.env[variable] = raw;
    await expect(
      new CompanyCalendarService().listEvents(cut, times),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(list).not.toHaveBeenCalled();
  });

  const booking = {
    eventId: 'event-1',
    start: times.timeMin,
    end: times.timeMax,
  };
  const event = {
    id: booking.eventId,
    status: 'confirmed',
    etag: '"revision"',
    start: { dateTime: booking.start },
    end: { dateTime: booking.end },
    extendedProperties: {
      private: { ecograndCompanyId: cut, ecograndEntryId: 'job-1' },
    },
  };

  it('checks the exact event in the configured company calendar', async () => {
    process.env[variable] = JSON.stringify({
      [cut]: config('cut-id'),
      [air]: config('air-id'),
    });
    get.mockResolvedValueOnce({ data: event });
    await expect(
      new CompanyCalendarService().verifyBooking(cut, 'job-1', booking),
    ).resolves.toEqual({ calendarId: 'cut-id', etag: event.etag });
    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        calendarId: 'cut-id',
        eventId: booking.eventId,
      }),
    );
    expect(remove).not.toHaveBeenCalled();
  });

  it.each([
    { id: 'another-event' },
    { etag: undefined },
    { status: 'cancelled' },
    { recurringEventId: 'recurring-parent' },
    { recurrence: ['RRULE:FREQ=DAILY'] },
    { end: { dateTime: '2026-12-03T00:00:00Z' } },
    { start: { date: '2026-12-01' } },
    { extendedProperties: undefined },
    {
      extendedProperties: {
        private: { ecograndCompanyId: air, ecograndEntryId: 'job-1' },
      },
    },
    {
      extendedProperties: {
        private: { ecograndCompanyId: cut, ecograndEntryId: 'another-job' },
      },
    },
  ])('rejects an unverified event', async (mismatch) => {
    process.env[variable] = JSON.stringify({ [cut]: config('cut-id') });
    get.mockResolvedValueOnce({ data: { ...event, ...mismatch } });
    await expect(
      new CompanyCalendarService().verifyBooking(cut, 'job-1', booking),
    ).rejects.toThrow(ConflictException);
    expect(remove).not.toHaveBeenCalled();
  });

  it('fails verification when Google cannot return the event', async () => {
    process.env[variable] = JSON.stringify({ [cut]: config('cut-id') });
    get.mockRejectedValueOnce(new Error('external data'));
    await expect(
      new CompanyCalendarService().verifyBooking(cut, 'job-1', booking),
    ).rejects.toThrow(BadGatewayException);
    expect(remove).not.toHaveBeenCalled();
  });

  it('reports a provider failure without exposing provider data', async () => {
    process.env[variable] = JSON.stringify({ [cut]: config('cut-id') });
    list.mockRejectedValueOnce(new Error('private provider message'));
    await expect(
      new CompanyCalendarService().listEvents(cut, times),
    ).rejects.toThrow(BadGatewayException);
  });
});

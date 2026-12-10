import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { calendar_v3 } from 'googleapis';
import { loadCompanyCalendarConfigs } from './company-calendar.config';
import {
  createGoogleCalendar,
  listGoogleCalendarEvents,
} from './google-calendar-client';
import { safeErrorCode } from '../logging/safe-error-code';

const calendarRequestTimeoutMs = 5000;

@Injectable()
export class CompanyCalendarService {
  private readonly logger = new Logger(CompanyCalendarService.name);
  private readonly routes = new Map<
    string,
    { calendarId: string; calendar: calendar_v3.Calendar }
  >();

  constructor() {
    try {
      for (const [companyId, config] of loadCompanyCalendarConfigs(
        process.env.ECOGRAND_COMPANY_CALENDARS_JSON,
      )) {
        this.routes.set(companyId, {
          calendarId: config.calendarId,
          calendar: createGoogleCalendar(config, [
            this.isSyntheticDeleteCalendar(companyId, config.calendarId)
              ? 'https://www.googleapis.com/auth/calendar.events'
              : 'https://www.googleapis.com/auth/calendar.readonly',
          ]),
        });
      }
    } catch {
      this.routes.clear();
      this.logger.warn(
        'Company calendars disabled due to invalid configuration.',
      );
    }
  }

  async listEvents(
    companyId: string,
    params: { timeMin: string; timeMax: string },
  ) {
    const route = this.requireRoute(companyId);
    try {
      return await listGoogleCalendarEvents(
        route.calendar,
        route.calendarId,
        params,
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Company calendar request failed (${safeErrorCode(error)}).`,
      );
      throw new BadGatewayException(
        'Company calendar is temporarily unavailable.',
      );
    }
  }

  async verifyBooking(
    companyId: string,
    entryId: string,
    booking: { eventId: string; start: string; end: string },
    syntheticOnly = false,
  ): Promise<{ calendarId: string; etag: string }> {
    const { calendar, calendarId } = this.requireRoute(companyId);
    let event: calendar_v3.Schema$Event;
    try {
      const result = await calendar.events.get(
        {
          calendarId,
          eventId: booking.eventId,
          fields:
            'id,status,start,end,etag,recurrence,recurringEventId,attendees,attendeesOmitted,extendedProperties(private)',
        },
        { timeout: calendarRequestTimeoutMs, retry: false },
      );
      event = result.data;
    } catch (error: unknown) {
      this.logger.warn(
        `Company calendar verification failed (${safeErrorCode(error)}).`,
      );
      throw new BadGatewayException(
        'Unable to verify the company calendar booking.',
      );
    }

    const owner = event.extendedProperties?.private;
    if (
      event.id !== booking.eventId ||
      event.status !== 'confirmed' ||
      !event.etag?.trim() ||
      event.recurringEventId ||
      event.recurrence?.length ||
      owner?.ecograndCompanyId !== companyId.toLowerCase() ||
      owner.ecograndEntryId !== entryId ||
      (syntheticOnly &&
        (owner.ecograndSyntheticCancellation !== 'true' ||
          event.attendeesOmitted ||
          event.attendees?.length)) ||
      Date.parse(event.start?.dateTime ?? '') !== Date.parse(booking.start) ||
      Date.parse(event.end?.dateTime ?? '') !== Date.parse(booking.end)
    ) {
      throw new ConflictException(
        'The Google event does not match this job booking.',
      );
    }
    return { calendarId, etag: event.etag };
  }

  assertCancellationEnabled(companyId: string, calendarId: string): void {
    this.requireCancellationRoute(companyId, calendarId);
  }

  private requireCancellationRoute(companyId: string, calendarId: string) {
    const route = this.requireRoute(companyId);
    if (
      !this.isSyntheticDeleteCalendar(companyId, calendarId) ||
      route.calendarId !== calendarId
    ) {
      throw new ServiceUnavailableException(
        'Google cancellation is disabled for this calendar.',
      );
    }
    return route;
  }

  async deleteVerifiedSyntheticBooking(
    companyId: string,
    booking: { calendarId: string; eventId: string; etag: string },
  ): Promise<void> {
    const route = this.requireCancellationRoute(companyId, booking.calendarId);
    if (!/^"[\x21\x23-\x7e]+"$/.test(booking.etag)) {
      throw new ConflictException('An exact Google event ETag is required.');
    }
    try {
      await route.calendar.events.delete(
        {
          calendarId: booking.calendarId,
          eventId: booking.eventId,
          sendUpdates: 'none',
        },
        {
          headers: { 'If-Match': booking.etag },
          timeout: calendarRequestTimeoutMs,
          retry: false,
        },
      );
    } catch (error: unknown) {
      const failure = error as {
        response?: {
          status?: number;
          data?: { error?: { errors?: { reason?: string }[] } };
        };
      };
      if (failure?.response?.status === 412) {
        throw new ConflictException(
          'The Google event changed after confirmation.',
        );
      }
      if (
        failure?.response?.status === 410 &&
        Array.isArray(failure.response.data?.error?.errors) &&
        failure.response.data.error.errors.some(
          ({ reason }) => reason === 'deleted',
        )
      )
        return;
      this.logger.warn(
        `Company calendar deletion failed (${safeErrorCode(error)}).`,
      );
      throw new BadGatewayException(
        'Unable to complete Google Calendar cancellation.',
      );
    }
  }

  private isSyntheticDeleteCalendar(
    companyId: string,
    calendarId: string,
  ): boolean {
    return (
      ['development', 'test'].includes(process.env.NODE_ENV ?? '') &&
      process.env.ECOGRAND_SYNTHETIC_CALENDAR_DELETE_COMPANY_ID?.toLowerCase() ===
        companyId.toLowerCase() &&
      process.env.ECOGRAND_SYNTHETIC_CALENDAR_DELETE_ID === calendarId
    );
  }

  private requireRoute(companyId: string) {
    const route = this.routes.get(companyId.toLowerCase());
    if (!route)
      throw new ServiceUnavailableException(
        'Company calendar is not configured.',
      );
    return route;
  }
}

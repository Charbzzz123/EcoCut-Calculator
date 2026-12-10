import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { calendar_v3 } from 'googleapis';
import { loadCalendarConfig } from './calendar.config';
import type { CreateCalendarEventDto } from './dto/create-calendar-event.dto';
import type { CalendarEventDto } from './dto/calendar-event.dto';
import type { UpdateCalendarEventDto } from './dto/update-calendar-event.dto';
import { safeErrorCode } from '../logging/safe-error-code';

import {
  createGoogleCalendar,
  listGoogleCalendarEvents,
} from './google-calendar-client';

@Injectable()
export class CalendarService {
  private readonly logger = new Logger(CalendarService.name);
  private calendarId?: string;
  private calendar?: calendar_v3.Calendar;

  constructor() {
    try {
      const config = loadCalendarConfig();
      this.calendarId = config.calendarId;

      this.calendar = createGoogleCalendar(config);
      this.logger.log('Google Calendar ready.');
    } catch (error) {
      this.logger.warn(`Google Calendar disabled (${safeErrorCode(error)}).`);
    }
  }

  async createEvent(
    payload: CreateCalendarEventDto,
    requestId?: string,
  ): Promise<calendar_v3.Schema$Event> {
    const { calendar, calendarId } = this.requireCalendar();
    const requestBody: calendar_v3.Schema$Event = {
      summary: payload.summary,
      description: payload.description ?? undefined,
      location: payload.location,
      start: {
        dateTime: payload.start,
        timeZone: payload.timeZone ?? 'America/Toronto',
      },
      end: {
        dateTime: payload.end,
        timeZone: payload.timeZone ?? 'America/Toronto',
      },
      attendees: payload.attendees?.map((email) => ({ email })),
    };

    this.logger.log('Creating calendar event.');

    if (
      requestId !== undefined &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        requestId,
      )
    ) {
      throw new BadRequestException('Invalid idempotency key.');
    }
    const eventId = requestId && `ecogrand${requestId.replaceAll('-', '')}`;
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(requestBody))
      .digest('hex');
    if (eventId) {
      requestBody.id = eventId;
      requestBody.extendedProperties = {
        private: { ecograndBookingRequest: fingerprint },
      };
    }

    try {
      const { data } = await calendar.events.insert({
        calendarId,
        requestBody,
      });
      return data;
    } catch (error) {
      if (
        !eventId ||
        (error as { response?: { status?: number } }).response?.status !== 409
      ) {
        throw error;
      }
      const { data } = await calendar.events.get({ calendarId, eventId });
      if (
        data.status === 'cancelled' ||
        Date.parse(data.start?.dateTime ?? '') !== Date.parse(payload.start) ||
        Date.parse(data.end?.dateTime ?? '') !== Date.parse(payload.end) ||
        data.summary !== payload.summary ||
        data.extendedProperties?.private?.ecograndBookingRequest !== fingerprint
      ) {
        throw new ConflictException(
          'The existing calendar booking needs review.',
        );
      }
      return data;
    }
  }

  async deleteEvent(
    eventId: string,
  ): Promise<{ eventId: string; deleted: boolean }> {
    const { calendar, calendarId } = this.requireCalendar();
    await calendar.events.delete({
      calendarId,
      eventId,
    });

    this.logger.log('Deleted calendar event.');

    return { eventId, deleted: true };
  }

  async updateEvent(
    eventId: string,
    payload: UpdateCalendarEventDto,
  ): Promise<calendar_v3.Schema$Event> {
    const { calendar, calendarId } = this.requireCalendar();
    const requestBody: calendar_v3.Schema$Event = {
      summary: payload.summary,
      description: payload.description,
      location: payload.location,
      start: payload.start
        ? {
            dateTime: payload.start,
            timeZone: payload.timeZone ?? 'America/Toronto',
          }
        : undefined,
      end: payload.end
        ? {
            dateTime: payload.end,
            timeZone: payload.timeZone ?? 'America/Toronto',
          }
        : undefined,
      attendees: payload.attendees?.map((email) => ({ email })),
    };

    this.logger.log('Updating calendar event.');

    const { data } = await calendar.events.patch({
      calendarId,
      eventId,
      requestBody,
    });

    return data;
  }

  async listEvents(params: {
    timeMin: string;
    timeMax: string;
  }): Promise<CalendarEventDto[]> {
    const { calendar, calendarId } = this.requireCalendar();
    return listGoogleCalendarEvents(calendar, calendarId, params);
  }

  private requireCalendar(): {
    calendar: calendar_v3.Calendar;
    calendarId: string;
  } {
    const calendar = this.calendar;
    const calendarId = this.calendarId;
    if (!calendar || !calendarId) {
      throw new Error(
        'Google Calendar is not configured. Set GOOGLE_CALENDAR_CREDENTIALS or GOOGLE_CALENDAR_CREDENTIALS_PATH before calling this endpoint.',
      );
    }
    return { calendar, calendarId };
  }
}

import {
  BadGatewayException,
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
            'https://www.googleapis.com/auth/calendar.readonly',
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

  private requireRoute(companyId: string) {
    const route = this.routes.get(companyId.toLowerCase());
    if (!route)
      throw new ServiceUnavailableException(
        'Company calendar is not configured.',
      );
    return route;
  }
}

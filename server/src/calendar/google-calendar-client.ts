import { calendar_v3, google } from 'googleapis';
import type { CalendarConfig } from './calendar.config';
import type { CalendarEventDto } from './dto/calendar-event.dto';

const CALENDAR_SCOPES = ['https://www.googleapis.com/auth/calendar'];

export function createGoogleCalendar(
  config: CalendarConfig,
  scopes = CALENDAR_SCOPES,
): calendar_v3.Calendar {
  const privateKey = config.credentials.private_key.replace(/\\n/g, '\n');
  const auth = new google.auth.JWT({
    email: config.credentials.client_email,
    key: privateKey,
    scopes,
  });

  return google.calendar({ version: 'v3', auth });
}

export async function listGoogleCalendarEvents(
  calendar: calendar_v3.Calendar,
  calendarId: string,
  params: { timeMin: string; timeMax: string },
): Promise<CalendarEventDto[]> {
  const { data } = await calendar.events.list({
    calendarId,
    timeMin: params.timeMin,
    timeMax: params.timeMax,
    singleEvents: true,
    orderBy: 'startTime',
  });

  return (data.items ?? [])
    .filter((event) => !!event.start?.dateTime || !!event.start?.date)
    .map((event) => ({
      id:
        event.id ??
        `${event.start?.dateTime ?? event.start?.date ?? Date.now()}`,
      summary: event.summary ?? 'Scheduled job',
      start: event.start?.dateTime ?? event.start?.date ?? '',
      end: event.end?.dateTime ?? event.end?.date ?? '',
      location: event.location ?? undefined,
      description: event.description ?? undefined,
    }));
}

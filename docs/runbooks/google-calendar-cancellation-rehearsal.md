# Google Calendar cancellation rehearsal

Use a dedicated Google test calendar and a service account that has event write access only to that calendar. Use fictional bookings and the local disposable PostgreSQL API. The rehearsal collects evidence for one target event and one control event.

## Prepare the fixtures

1. Start a disposable PostgreSQL database named `ecogrand_test_*` with migrations through 019. Use the test tenant to give the rehearsal user owner membership in the synthetic company. Set `NODE_ENV` to `development` or `test` and configure the API's synthetic PostgreSQL connection.
2. Set `ECOGRAND_COMPANY_CALENDARS_JSON` to the dedicated calendar configuration. Set `ECOGRAND_SYNTHETIC_CALENDAR_DELETE_COMPANY_ID` and `ECOGRAND_SYNTHETIC_CALENDAR_DELETE_ID` to that company UUID and exact calendar ID in both the local API and rehearsal process. Keep credential JSON and tokens in local secret configuration.
3. Set the Google calendar description to the exact text `EcoGrand synthetic cancellation rehearsal`. Create two accepted synthetic opportunities in the same company with no crew work. The preparation command will create their events and link both jobs.
4. In the rehearsal process, set `ECOGRAND_CALENDAR_REHEARSAL_JOB_ID` to the target entry UUID, `ECOGRAND_CALENDAR_REHEARSAL_CONTROL_JOB_ID` to the control entry UUID, and `ECOGRAND_CALENDAR_REHEARSAL_OWNER_TOKEN` to a current test-owner API bearer token. Set `ECOGRAND_CALENDAR_REHEARSAL_PORT` if the local API uses a port other than 3000.

Set `ECOGRAND_CALENDAR_FIXTURE_DATABASE_URL` to a local fixture-admin connection to the same disposable database as the API. Set `ECOGRAND_CALENDAR_REHEARSAL_START` to a fixed future UTC timestamp with milliseconds, such as `2099-12-01T12:00:00.000Z`. The command schedules two one-hour bookings two hours apart. Build and preflight before explicitly creating the fixtures.

```powershell
npm.cmd run build --prefix server
npm.cmd run prepare:calendar-rehearsal --prefix server
npm.cmd run prepare:calendar-rehearsal --prefix server -- --create
```

The command adds private ownership tags and stable event IDs. It creates events without guests or reminders. If preparation fails partway through, retry with the same company, calendar, jobs, and start time. It reuses intact Google fixtures and commits both database links together. After a completed rehearsal, use two new jobs for the next run.

## Run and record

From the repository root, build the server and run the read-only preflight.

```powershell
npm.cmd run build --prefix server
npm.cmd run rehearse:calendar --prefix server
```

After verifying the target and control, explicitly run the cancellation rehearsal against the synthetic target.

```powershell
npm.cmd run rehearse:calendar --prefix server -- --execute
```

The command confirms only a preview that matches the inspected event ID, version, and booking times. It executes the confirmed cancellation twice and checks that Google and PostgreSQL show the target cancelled while the control's Google revision and database booking are intact. Record the result and request UUID without recording credentials or customer data.

If execution fails after the request UUID is printed, keep that UUID and inspect the existing request before making another preview. Retry the same authenticated `POST /entries/postgres/companies/:companyId/:entryId/calendar/cancellation-requests/:requestId/execute` for a temporary failure. A changed event, missing access, or uncertain provider state requires review. Turn off the synthetic calendar opt-in after the rehearsal.

A mock or a successful read-only preflight does not satisfy the live cancellation gate.

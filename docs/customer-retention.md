# Returning customers and reminders

Planned work for the company hub. Follow the [implementation queue](work-tracker.md#returning-customers-and-reminders). The first goal is to work through last year's customers without missing a promised call or calling someone twice.

## One client, three different questions

- **Who are they?** Keep the existing Customer, Lead and Inactive labels. They come from opportunities. A former customer can still show Customer after several quiet years.
- **Should we reach out?** Give the client record one visible **Do not contact** switch for proactive outreach in this company. Under More, record a calls-only restriction when that is exactly what the person asked for. Preserve existing email and SMS opt-outs. A clear switch alone never establishes permission.
- **What happens next?** Record a result for this round or set a dated reminder with a note. A date, missed call or seasonal decline never changes the client's permanent preference.

A season is an optional reminder schedule. Anyone can call in, request a quote or book work at any time. An incoming call, new booking or new year never clears a restriction. No automated calls, messages, bookings or deletions.

## A morning in the callback list

Open **Reminders → Seasonal callbacks → Spring 2027**. Choose **All previous customers** or narrow to a service and completion period. Preview the counts and exclusions, then start the list. For example, of 100 past clients, 12 already booked, 5 opted out and 3 have a callback pending. That leaves 80 to call when these groups do not overlap.

Each card shows the client, phone, last completed service and date, prior price if available, current work and latest note. Save a result to advance. Keep the previous card available for correction. A saved result leaves the current work list immediately and remains in history.

| What happened          | What the app does                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interested             | Link an existing matching opportunity or offer a prefilled new one. Confirm before saving. Keep last year's completed job intact.                                         |
| Book now               | Open the existing booking flow. Count a booking only after it succeeds. A cancelled form leaves the call available.                                                       |
| Call Friday after 3    | Pick a date, optional time and note. Show one callback when due and pause overlapping outreach until resolved.                                                            |
| No answer or voicemail | Record the attempt. Offer a retry in three days. After three retries move to review. Both defaults are editable. Attempts never count as reached.                         |
| Skip this season       | Close this round for that service. Include the client again in the next matching round if still eligible. Offer a specific future date if requested.                      |
| Wrong number           | Set aside for correction. Keep the client and service history.                                                                                                            |
| Do not contact         | Confirm the scope, stop pending outreach across lists immediately and record who changed it and when. Reinstatement requires an explicit authorized action with a reason. |

If a customer declines all work this season, offer **Skip all services this season**. A decline on one quote alone is insufficient to infer this. For year-round companies use a named round or a date, with no season setup required.

## Building a reliable list

1. Start with previous customers with confirmed completed work. Offer last calendar year, custom dates, service, area, relationship and last interaction filters. Leads and accepted work without completion are separate choices. Use the completed run date for the selected service. Send missing or ambiguous dates to review. A calendar date or entry creation date cannot prove completion.
2. Preview all matching records across pages. Show the number selected, excluded and needing review, with one primary reason per person and other reasons available. Save reusable filters. Freeze the initial selection when starting, with an explicit refresh to add new matches.
3. Check current restrictions first, then existing work, callbacks, previous results and duplicate records. Hold missing, disputed or shared phone numbers for review when a duplicate call or restriction is possible. Keep household members independent. Treat unknown contact permission as needing review before outreach.
4. Recheck on opening a card and saving a result, including after another operator makes a change. One pending call per company, client and purpose across overlapping lists. Combine related services on one card without losing separate outcomes. An existing open quote goes to follow-ups. An accepted job goes to scheduling or booked work. Unrelated services remain eligible.
5. If a matching booking arrives independently, remove that call and show why. A cancellation goes to review before any retry. A new restriction takes precedence over every retry, saved list and callback. Preserve unrelated internal tasks. Check restrictions again on reinstatement before offering paused items for review.

## Everyday reminders and settings

**Add reminder** from the hub or a client record needs only a title and due date. Offer Today, Tomorrow, Next week and Pick date. Optional time, client, notes, category, assignee and repetition belong under More. Allow personal work tasks without a client. Client callbacks use the same contact checks everywhere. Bulk creation previews the selection and creates one independently completable reminder per client.

Show Today, Overdue, Upcoming, Seasonal callbacks, Review and Completed. Allow snooze, complete, correct and stop future repeats while preserving history. Support daily, weekly, monthly, yearly and custom intervals. Count a missed recurring task once until handled. Use company-local dates including daylight saving changes.

Under **Company Settings → Reminders**, allow zero or more named seasons, start dates, advance notice, retry rules and an adjustable inactivity review starting at 12 months. Suggest a review after the last completed service or recorded two-way contact, whichever is later. Unanswered attempts and edits do not reset the clock. Flag missing history separately. This review never changes the relationship, grants permission or controls data deletion.

## Fit with the existing app

- Extend the [company hub](architecture/company-hub.md#client-follow-ups) and PostgreSQL Client Book. Keep CRM-3's single next action per opportunity. Display linked actions once and update them through CRM-3. Store independent reminders separately so a callback never requires a fake opportunity. Keep the default SQLite app unchanged.
- Add company-scoped preferences, saved lists, round membership, reminders and a history of outcomes through reviewed migrations. Use the existing owner transaction, database row security, company-qualified links, revision checks and retry IDs. Save each result and its next action together. Retried bulk requests must never duplicate calls.
- Start with current company owners. Require explicit company permissions before enabling manager or employee assignments. Membership administration alone grants no client access. Keep notes out of operational logs. Review retention and restore handling before real data.
- Count selected, remaining, attempted, reached, interested and booked separately. Show unique returning clients who completed work in both periods divided by prior-period clients with completed work. Show the dates, service, numerator and denominator. Keep independently booked customers distinct from list conversions.
- Verify each story with fictional data, PostgreSQL and browser checks. Keep providers isolated. Final rehearsal includes two companies, concurrent edits, retries, revocation, restart, backup restore, keyboard and mobile use.

## Local implementation evidence

CRM-4–6 extend the synthetic PostgreSQL workspace through migration 043. Open Client Book, select a client and choose Contact preferences and callback. Open Reminders from the workspace for standalone tasks, seasons and previews. CRM-3 actions remain in Follow-ups. Changes retain actor, reason and revision history. Existing Communications suppressions remain authoritative.

The disposable PostgreSQL rehearsal checks owner access, replay, stale revisions, restriction suppression and season saves. A Chromium journey saves, snoozes and completes a task through the API. The default SQLite workflow remains unchanged. Seasonal rounds and outcome recording are covered by CRM-7. FIN-14 remains parked for the owner walkthrough.

## Seasonal callback rounds

Open Reminders → Seasonal callbacks. Start a named round with completion dates and an optional service. Starting freezes eligible clients. Overlapping rounds and existing restrictions are checked again when saving an outcome. Save a note and advance to the next available card. Open recorded outcomes to correct a result and inspect its history. If a save is rejected because the round, booking or contact permission changed, refresh the same round before opening a card again. A failed refresh keeps those actions unavailable.

No-answer defaults to a retry after three days, with three retries before review. Adjust both settings when starting a round. Call-later creates a dated callback. A confirmed do-not-contact result also records the client restriction. Skipping all services applies to rounds with the same name. Changing the due date in Reminders keeps the callback in its original round. It becomes available on the revised date in the company time zone. Correcting an outcome preserves existing contact restrictions.

## Repeat work

On a callback card choose **Link opportunity or book**. Find matching work for the service, link an existing opportunity or enter a value for a new one. Select **Book now** to choose a local time window. Confirm the note and work to save together. Cancel leaves the card unchanged.

Open **Cards and recorded outcomes → Review matching work** for a job booked separately. If several jobs match, choose one using its date and address. Changing the selection clears the booking fields and confirmation. Link an existing booking to record it without scheduling again. If someone moved the booking while you were reviewing it, refresh and confirm the new details. Open **View job** for changes or to review a cancellation. Unrelated services remain separate. The workflow uses local bookings only.

Missing or shared phone numbers put proactive callbacks on hold, including when the same number is stored with and without a North American country code. Review the client and contact preferences before continuing. Held callbacks stay out of dashboard due counts. You can still record a job requested by the client.

## Bulk and recurring tasks

Open Reminders → Bulk and recurring reminders. For client tasks, choose a completion period and optional service, then preview the eligible clients. Narrow the filter if more than 500 are eligible. Creating tasks checks the selection again and asks for a new preview if it changed. Retrying the same save preserves the original tasks.

For a personal task, choose the first due date, repeat frequency and interval. Complete a task to generate its next occurrence. Missed periods produce one next future task. Monthly and yearly repeats retain the original day where the month permits. Edit future repeats to change the template or stop generation. Existing tasks remain available.

Assignment is optional and limited to active owners of the company. A revoked owner is shown as unassigned and is not assigned to future occurrences. Bulk client tasks are internal tasks. Proactive callbacks continue through the contact checks in the callback workflow. Migration 046 adds series history and occurrence links to the synthetic PostgreSQL store.

## Dashboard activity

The company dashboard shows due today and overdue tasks, inactive clients and missing dated history. Open a count to review its records across pages. Contact restrictions suppress pending callbacks from due counts.

Review settings default to 12 months and UTC. Set the company time zone and a threshold from 1 to 120 months, or disable inactivity reviews. A client becomes inactive on the threshold date using the latest confirmed completion or recorded two-way callback outcome. Unanswered attempts do not reset the date. Corrected outcomes use the latest revision for each round. Clients without a reliable date appear under missing history. These reviews never change permissions or relationship labels. Migration 047 records settings changes with the owner and revision.

## Returning customer report

Open **Company dashboard → Returning customer report**. Choose non-overlapping prior and comparison periods and optionally a service. Dates use the company time zone and include both endpoints. The returning rate divides unique clients with completed work in both periods by unique clients with completed work in the prior period. An empty denominator has no rate.

Callback counts use unique clients. Selection uses rounds created during the comparison period. Attempts and contacts use the date of the recorded attempt, with corrections applied to that attempt. Service filtering uses the round service for callback activity. Scheduled bookings use their current start date and job service. A booking created through callback confirmation is counted separately from independently booked work, including inbound bookings linked later. Cancelled and completed bookings are excluded. A client with different jobs can appear in both booking groups.

## Recovery rehearsal

The synthetic PostgreSQL rehearsal creates a client, follow-up, callback round and reminder, records a restriction, and compares the saved views using a fresh application and connection pool. With the PostgreSQL restore tools configured, it repeats the checks against a logical backup restored into a disposable database. It checks concurrent replay, denied company access and immediate revocation. The browser rehearsal also uses a mobile viewport to save, reload and complete a reminder and navigate callbacks and the report. Client Book, follow-ups and booking regressions run in the same storage suite. Hosted recovery and real-provider verification remain separate release gates.

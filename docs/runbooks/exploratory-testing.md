# Application integration and exploratory testing

This runbook gives PROD-7B, PROD-7C, PROD-7D, and the cross-module rehearsal in PROD-7E one repeatable test plan. It is a living plan, not evidence that the final release has passed. Run focused checks during implementation; run the complete owner-pilot pass only after the release candidate and staging environment are stable.

Use synthetic companies, people, jobs, addresses, and amounts. Use disposable databases and provider fakes. Keep outbound messages and billable provider calls disabled. A mock proves application behavior against that mock, not provider delivery or production readiness. Re-run affected cases after any code, migration, configuration, or fixture change.

## Current behavior and boundaries to keep visible

- Accepted client jobs with a calendar date are offered to Start Next Job. Leads, declined jobs, and accepted jobs without a date are excluded. The board can start now or schedule later; its linked job fields are prefilled and read-only. Scheduled assignment history has separate edit, cancel, and reassignment actions.
- Active employees feed the crew readiness picker. Saving an assignment writes employee history and assignment-hours records. Start now also attempts to move the linked client job to In progress. Treat a failed cross-module save as an atomicity test: no misleading half-saved assignment or job state may remain.
- Manage Employees hours and job history use the employee API. Finance payroll is currently a fictional in-memory preview with its own sample workers and shifts. Adding an employee or recording crew hours does not automatically add them to Finance payroll. That integration is future work tracked by FIN-17; tests must report it as a known boundary, not a passed connection.
- Contract income, employee pay, expenses, equipment, and cash are different records. A job link should make a source record findable in the relevant view; it must not silently copy the same money movement into a second ledger.
- The local demo role header is not production authentication. Company isolation and denied access require the production-like PostgreSQL runtime and simulated identity described in the isolation runbook.

## Outcomes and ownership

| Work    | Purpose                                             | Exit evidence                                                                                                                                       |
| ------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| PROD-7B | Whole-app UI and UX review                          | Screen inventory, desktop/mobile/keyboard results, screenshots for defects, and fixed/retested launch blockers                                      |
| PROD-7E | Cross-module data contracts and dispatch edge cases | Completed test cases in this runbook, source/target record comparisons, explicit answers for the decision checks below, and linked defects for gaps |
| PROD-7C | Final end-to-end integration review                 | One complete synthetic job lifecycle with linked Finance and Inventory records, isolation, retry, correction, and recovery evidence                 |
| PROD-7D | Final exploratory release-candidate pass            | Complete coverage ledger across all in-scope screens and journeys, dated to the exact candidate commit                                              |

PROD-7E is a focused implementation-era rehearsal. PROD-7C repeats its relevant cases on the final staging candidate. PROD-7D explores every in-scope route after implementation is complete. A green test suite alone does not close any of these manual and deployment-specific outcomes.

## Test setup and evidence

Before a run, record:

1. Tracker ID, commit SHA, branch/tag, environment, database type and migration level.
2. Browser and version, viewport/device, time zone, company, simulated identity and role.
3. Fixture IDs and starting state for each source record; use no real client or employee details.
4. Enabled provider fakes, disabled live delivery, and whether the run covers frontend-only, API, PostgreSQL, or staging.

For each case, record `PASS`, `FAIL`, `BLOCKED`, or `NOT IN SCOPE`; include exact steps, expected and actual results, source and destination record IDs, timestamps, screenshots or redacted logs, and defect link. `BLOCKED` is not a pass. Never put credentials, tokens, contact details, or database files in evidence.

For each write, compare four views where available: the form result, refreshed UI, API response, and persisted source/linked rows. Reload and reopen records. Confirm amounts and counts once, IDs and company scope match, and retries do not duplicate data. Keep provider simulation evidence separate from staging provider evidence.

Use two fictional companies (EcoCut and EcoAir), two owners, a manager, and a read-only/employee identity. Add similar names and shared-looking contact values to expose accidental cross-company matching. Seed an active employee, an inactive employee, an employee with a future assignment, an accepted dated job, an accepted undated job, a lead, a declined job, and a completed job. Seed a conflict-free date and an overlapping date. Record fixture IDs in the run sheet rather than relying on changing demo seed data.

## Decision checks to resolve before calling behavior correct

Record the agreed answer and link the product decision or issue. Until resolved, mark affected cases `BLOCKED` or `FAIL`, not passed.

| Decision                                      | Scenario that exposes it                                                               | Safe acceptance target                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A far-future accepted job is chosen for today | Select a job dated weeks away from Start Next Job                                      | Show the booked date and explain the timing. Offer an explicit, confirmed reschedule path if the operator intends to move the client booking. Starting a crew run now must not silently overwrite the client's appointment date. Keep dispatch time, client appointment time, and assignment time understandable and consistent. |
| A near job should move further away           | Edit a scheduled assignment or client appointment                                      | Provide a discoverable schedule-management action, show the old and new times, validate conflicts, and state which linked records move. Save once and refresh all affected views.                                                                                                                                                |
| Which schedule does an edit change?           | Reschedule a linked job with crew already assigned                                     | Define whether the action changes the client booking, employee assignment, or both. Prevent a stale split where calendar/job and employee history disagree. Preserve completed history and explain canceled/replaced bookings.                                                                                                   |
| Employee to payroll connection                | Add employee, assign a job, end it, and record approved hours                          | Current payroll preview is disconnected. Show this as a known FIN-17 boundary. Do not claim pay cost or payroll totals update from roster/job changes. Decide the eventual approved-hours and pay-rate source before implementation.                                                                                             |
| What counts as a job/client for dispatch?     | Create a lead, accept it, add/remove its date, decline it, then refresh Start Next Job | Only records meeting the documented accepted-and-dated rule appear; status changes remove or add them predictably after refresh. A manual job must remain clearly labeled as unlinked.                                                                                                                                           |

UX acceptance target for all decisions: operators can tell what record is changing, what time it will use, what will happen to the other linked records, and how to recover before they confirm.

## Ordered test cases

### A. Navigation, identity, and company context

| ID      | Steps                                                                                                                            | Expected result                                                                                                                                                                 |
| ------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| INT-001 | Sign in as each synthetic identity; open home, Clients, Employees, Start Next Job, Finance, Inventory, and a direct record link. | Only allowed routes/actions are available. Denied direct links and API calls disclose no record details. Company name/theme and navigation stay consistent after route changes. |
| INT-002 | In EcoCut, open a record; switch to EcoAir while a slow read/write is pending; use Back, refresh, and browser history.           | Prior company data clears immediately. A late EcoCut response cannot repopulate EcoAir. Links, totals, and form selections stay in the active company.                          |
| INT-003 | Use two tabs on different companies; submit an edit from each; switch roles and revoke/expire the simulated session.             | Each write is scoped server-side. Expired/revoked access is denied. No UI-only company or role state grants data access.                                                        |
| INT-004 | Use a manager and read-only identity on employee, job, and Finance actions.                                                      | Allowed work is clear; denied writes fail in the API as well as the UI, with no partial record or stale success toast.                                                          |

### B. Client and job lifecycle into dispatch

| ID      | Steps                                                                                                                                                                   | Expected result                                                                                                                                                                                                                           |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JOB-001 | Create a synthetic lead with required details; search Client Book and reopen its history.                                                                               | One client/opportunity exists with a stable ID and correct company. Validation identifies missing fields; double-click/retry creates no duplicate.                                                                                        |
| JOB-002 | Accept the lead, set a dated appointment, save, and open Start Next Job or refresh its job list.                                                                        | The accepted dated job appears once with the canonical client/job label, address, status, and booked window. It is linked by ID, not a copied text label.                                                                                 |
| JOB-003 | Create accepted-undated, open-lead, declined, and completed records. Check normal and advanced picker filters.                                                          | Only documented eligible jobs appear. Completed jobs require the explicit advanced option and cannot be started as an ordinary active booking if already running/completed.                                                               |
| JOB-004 | Rename the client after creating a job; inspect Client Book, job detail, employee history, Start Next Job, and export.                                                  | Current profile name updates where intended; job snapshot label and linked IDs follow the documented canonical-label rule. No duplicate client/job appears.                                                                               |
| JOB-005 | Select a job dated weeks away; inspect Start now and Schedule later without saving, then run the agreed decision flow.                                                  | The booked appointment is visible. Dispatch cannot silently rewrite it. The explicit reschedule action identifies whether the source appointment, crew assignment, or both will change and shows the resulting dates before confirmation. |
| JOB-006 | Select a near job and move it later; repeat by moving a later job sooner. Include conflict, invalid/reversed times, and a daylight-saving boundary.                     | Date/time validation and conflict messaging identify affected crew and records. Accepted changes persist once and refresh all relevant views. Invalid/conflicting changes leave previous data intact.                                     |
| JOB-007 | Start a linked job now, force the linked client update to fail, then retry.                                                                                             | Assignment/history/hours and client execution status remain mutually consistent. Failure is visible and retry is safe; no orphan active crew run or duplicate history/hours row remains.                                                  |
| JOB-008 | Schedule for later, edit the schedule, cancel, and reassign a scheduled assignment; inspect the client source, calendar, employee history, readiness, and linked hours. | The agreed schedule ownership is respected. Cancel/reassign/edit aligns every linked row, releases or updates readiness, and preserves an audit trail.                                                                                    |
| JOB-009 | Start a run, clock out one member, end it, attempt double start/end, and test a second run with overlapping crew.                                                       | One active run per employee. Runtime hours and history agree. Duplicate actions are harmless or clearly rejected. A worker leaving mid-run does not incorrectly end the crew run.                                                         |
| JOB-010 | Complete a job and create a continuity follow-up with each category and missing reason.                                                                                 | Completed history is retained; continuity requires category/reason, links to the correct prior record, and does not reopen or duplicate the completed client contract.                                                                    |

### C. Employee roster, crew, and hours

| ID      | Steps                                                                                                                                       | Expected result                                                                                                                                                              |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EMP-001 | Add an active employee with rate/contact data; refresh roster, readiness, and Start Next Job. Add a normalized duplicate.                   | One employee appears in roster and readiness; valid active employee can be selected. Duplicate is rejected. Company and employee IDs match.                                  |
| EMP-002 | Add an employee in EcoCut and inspect EcoAir, Finance payroll, and employee reports.                                                        | Employee stays in EcoCut. Payroll preview does not auto-populate and is recorded as the FIN-17 boundary. No invented payroll value is reported.                              |
| EMP-003 | Inactivate/archive an employee with no work, then one with scheduled and active work.                                                       | New assignments block inactive staff. Existing history remains attributable. The app explains and enforces any required cancel/reassign/clock-out step before archive.       |
| EMP-004 | Select employees with free, future-booked, overlapping, inactive, and already-running states; try a crew change in two tabs.                | Readiness reflects server data and actual chosen time. Blocking employee and reason are specific. No overlapping assignment persists, including under concurrent submission. |
| EMP-005 | Schedule, start, clock out early, end, manually correct hours, and edit linked job hours.                                                   | History and hours stay linked and totals update once. A manual correction is clearly distinguished and audited. Linked site/address derives from the job.                    |
| EMP-006 | Test no crew, one worker, many workers, stale readiness, API timeout, rapid save, and partial bulk completion.                              | Required crew and blockers are clear; retries do not duplicate rows. Partial failures name succeeded/failed rows and preserve retry selection.                               |
| EMP-007 | Compare Employee history, assignment analytics, CSV, and lifecycle reporting for scheduled, late, completed, canceled, and continuity rows. | Counts, hours, status, date filters, and canonical labels agree. Exports respect selected company/date range and contain no other company rows.                              |

### D. Finance and Inventory connections

| ID      | Steps                                                                                                                          | Expected result                                                                                                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| FIN-001 | Confirm a contract from an accepted job, record deposit/payment/refund, amend or cancel, and inspect job/client/Finance views. | One contract is linked to the accepted job. Balances and history follow contract rules; later quote edits do not rewrite agreed amount. Retries/reversals preserve one auditable movement. |
| FIN-002 | Add a job-linked supplier bill/expense and payment; inspect Finance and daily cash.                                            | The expense is visible once in bills/expenses and once as cash when paid. Job link is navigable; unpaid bill does not falsely reduce cash.                                                 |
| FIN-003 | Register equipment, link a repair cost, record stock use on a job, return unused stock, and reverse a movement.                | Equipment cost and job stock history link to the source job/expense without double counting. Negative stock, excessive return, and cross-company links are rejected.                       |
| FIN-004 | Add employee, run an assignment, and record hours; inspect payroll preview and labor reporting.                                | Demonstrate the disconnected preview boundary. Do not count this as integration success until FIN-17 delivers a defined approved-hours/payroll connection.                                 |
| FIN-005 | Record payment, refund, transfer, count, reversal, and retry across dates.                                                     | Contract balances, cash ledgers, and company totals use the intended effective dates and each movement exactly once. Transfers do not become income or expense.                            |

### E. Reliability, recovery, and boundary cases

| ID      | Steps                                                                                                                            | Expected result                                                                                                                                                       |
| ------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SYS-001 | Double-click saves; replay the same request ID; send same ID with altered payload; interrupt before/after server commit; retry.  | Same request returns the original outcome once. Altered reuse is rejected. UI distinguishes unknown outcome from definite failure and reconciles by reloading.        |
| SYS-002 | Submit stale forms from two tabs; change client, employee, or job status from another tab before save.                           | Stale updates are rejected or safely reconciled with a clear refresh path. No lost update or relationship to an obsolete record.                                      |
| SYS-003 | Test empty, loading, slow, offline, 4xx, 5xx, and malformed API responses; recover service and retry.                            | No endless spinner or false success. Empty state differs from error. Retry preserves valid input and does not replay a committed mutation twice.                      |
| SYS-004 | Exercise midnight, locale, time zone, daylight-saving transitions, month/year bounds, and invalid date ranges.                   | Displayed and persisted instants agree with company time-zone policy. No silent date shift; invalid ranges are blocked and explained.                                 |
| SYS-005 | Run two-company reads/writes/searches/exports/direct links and background work with same names and IDs where allowed.            | Database/API enforcement denies cross-company access, including totals and linked-record lookup. Repeat with pool reuse and role revocation in disposable PostgreSQL. |
| SYS-006 | Restart the app; take and restore the prescribed disposable backup; compare source IDs, linked rows, totals, and pending states. | Recovery follows the relevant database runbook. Restored data is internally consistent and no live SQLite file-copy shortcut is used.                                 |

### F. Whole-app UI and UX sweep (PROD-7B)

Create a route inventory from the router and user-visible navigation. For every in-scope route, exercise the primary action once and inspect loading, populated, empty, validation, error/retry, success, and destructive-confirmation states where applicable. Cover home/quick stats, company hub, client book, jobs/calendar, Start Next Job, employees, Finance sections, Inventory, communications, and settings that are in pilot scope.

At desktop and narrow mobile widths, check:

- Company identity and current location are clear; back/forward and direct links preserve context.
- Primary actions stand out; rare actions remain secondary; totals and urgent blockers are visible before long details.
- Labels name the actual object/action; schedule forms state timezone and which linked records change.
- Validation appears beside the field and in a useful summary; the failing section opens; focus moves predictably.
- Keyboard-only use can reach, operate, and exit dialogs, pickers, filters, tables, and confirmations. Focus is visible and returns to the triggering control.
- Touch targets, long company/client/employee names, zoom, contrast, horizontal overflow, sticky controls, and screen-reader labels remain usable.
- Browser console errors and performance warnings are triaged by route; record the warning and visible impact instead of treating every warning as a failed journey automatically.
- Cancel, undo/reversal, archive, delete, reschedule, and completion explain consequences before the irreversible step.

Capture screenshots only for defects or ambiguous decisions, with synthetic data. Attach viewport and route. Each blocker needs a reproduction and retest on the fixed commit.

## Final end-to-end journey (PROD-7C)

Run once per company and at least once with an owner and a manager. Use a synthetic customer with a future appointment and two active crew members.

1. Create and accept the customer job; confirm the dated job appears once in Client Book and Start Next Job.
2. Verify the source booking date and crew readiness. Dispatch now only after explicitly resolving the far-date decision; also exercise Schedule later and a later reschedule.
3. Assign two employees, start, clock out one worker early, and end the run. Compare client execution state, employee history, hours, and readiness.
4. Complete the client job. Confirm one contract and record a partial customer payment. Verify the contract balance and cash activity separately.
5. Record one job-linked expense and one inventory use. Verify both point to the same job, each source amount is counted once, and returns/reversals preserve history.
6. Inspect lifecycle reports and exports. Confirm source IDs, statuses, crew hours, company/date filters, and totals match the records.
7. Retry a payment and assignment request, correct a mistake by reversal, restart, and repeat a read from the restored disposable database.
8. Switch companies and attempt direct-link/API access to each EcoCut record as EcoAir. All denied views and totals must remain empty; repeat in reverse.

Do not label the journey complete while the payroll preview is treated as connected, the reschedule semantics remain unresolved, a linked record is missing/duplicated, or any company boundary is unverified.

## Coverage ledger and exit rules

Keep one row per test ID and variation:

| Test ID / variation | Commit and environment | Company / role | Device and viewport | Result | Evidence / defect | Retest commit |
| ------------------- | ---------------------- | -------------- | ------------------- | ------ | ----------------- | ------------- |
|                     |                        |                |                     |        |                   |               |

Prioritize unauthorized access, data loss, duplicate financial movements, incorrect schedules, broken job/employee links, and misleading totals as release blockers. A blocker stays open until fixed and retested. A product decision without an agreed answer is blocked. Any change after a pass invalidates the directly affected cases and related regression cases.

Close PROD-7B/7C/7D/7E only when each in-scope ID has evidence or an explicit owner-approved exclusion, all blockers are fixed and retested, unresolved decisions are recorded, FIN-14 is complete, and the exact release candidate is identified. Owner acceptance and release sign-off remain separate from these engineering results.

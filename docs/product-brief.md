# EcoCut Product Guide

**Approved product rule.** Chats in EcoCut are read-only: operators can search and read conversations and open them from client records, but cannot reply there. Client SMS may only be sent through the deliberate Broadcast workflow. Broadcast test and campaign messages can incur Quo API message-credit charges; do not send Quo texts from any other feature. Contact-record sync is a separate provider-data decision.

Status: release scope updated 2026-12-03. Operating decisions remain open. Confirmed constraints: 4–10 occasional internal users and the lowest practical operating cost. There is no Canada-only hosting or processing requirement; future tax calculations must use the applicable jurisdiction.

## Purpose and users

EcoCut is an internal operations workspace for recording leads and customers, scheduling jobs and crews, tracking employee hours, and reviewing customer conversations. Owners use the pilot first. Employee access is assigned per company after the pilot.

## Lead and customer stages

An opportunity has one current `salesStatus`: **Open**, **Accepted**, or **Not proceeding**. Reopening changes its current status to Open; the client book does not keep a customer-facing timeline of status changes. Detailed change logs, if needed, belong in application audit logs. Execution states (**Scheduled**, **In progress**, **Completed**) remain separate. Starting a crew run immediately marks its linked client job **In progress**; the job stays active if a crew member clocks out early and becomes **Completed** only when the run ends. Actual start/end times and tracked crew hours appear in the client history. While a run is active, the job cannot be edited, rescheduled, reopened, or deleted. A failed linked-job update must not leave the crew run falsely reported as started or finished.

The client relationship is derived from current opportunity statuses: **Customer** if any opportunity is Accepted; otherwise **Lead** if at least one is Open; otherwise **Inactive** when all are Not proceeding. Reopening changes the relationship dynamically. A completed job cannot be reopened; create a new copy for next year instead. The copy reuses the existing job form with prior details prefilled and editable, and creates a separate accepted, scheduled job.

**Client Book:** Show Lead / Customer / Inactive beside each name, an open-opportunity count, a total Open opportunities stat, and a **To schedule** stat/count for accepted jobs without a date. In History, show each job's current status and a separate Finished marker only when explicitly completed in Jobs Finished; a past date alone does not mean the work is finished. Show follow-up notes on accepted jobs awaiting a date.

**Acceptance and scheduling:** Mark accepted opens a choice to schedule now or accept with date TBD. Schedule now uses the same calendar scheduler component as the Add Customer page and saves the calendar event. Accepted without a date shows **To schedule**, stores an optional follow-up note, and creates no calendar event. Reopening a scheduled, unfinished job removes its linked calendar event. Past-dated or completed jobs cannot be reopened. Status changes do not send customer communications.

**Crew assignment:** An accepted job can have a calendar date without reserving employees. When work starts, the operator picks the available crew in Start Next Job. The server checks active employee status and schedule overlaps against the actual start time, then records the crew clock-in and marks the client job In progress as one operation. If the linked client update fails, the employee assignment is rolled back so no false active run remains.

**Migration:** Existing `variant: customer` entries start as Accepted; existing `variant: warm-lead` entries start as Open. Preserve `variant` for entry-form/calendar compatibility, but use current `salesStatus` as the opportunity lifecycle source of truth. Backfill old local records on service startup without provider calls. Derive client `relationshipStatus` (`lead`, `customer`, `inactive`) and pending scheduling from current opportunity data.

**Acceptance examples:** A new lead has `salesStatus=open`, shows Lead, and increments the open count. Marking its only opportunity Not proceeding changes the client to Inactive; reopening it changes the client to Lead. Accepting one of two opportunities changes only that opportunity to Accepted, changes the client label to Customer, and leaves one open. Reopening it changes its current status back to Open; if no other job is accepted, the client becomes a Lead. Accepting without a date keeps the client a Customer and increments To schedule.

## Company workspaces

**Approved direction.** EcoCut and EcoAir will use one CRM with a company switcher. Authorized staff can use the same login to switch between the companies they have access to. Each company can have its own settings, service catalog, and integrations.

One production PostgreSQL project serves both companies. Business records are scoped to their company, with independent memberships and provider settings. The API and database enforce that scope on direct URLs, search, exports and linked records.

## Current usable scope

The app has routes for Home, Clients, Manage Employees, Start Next Job, Broadcast, and Chats. It has a Nest API and local SQLite persistence. Calendar, address lookup, email, and Quo integrations depend on external configuration. The original financial calculator, funds, invoice sequence, and undo workflow described in the [functionality catalog](app-functionality.md) are **planned scope**, not an accepted claim about the current application.

## First live-release outcome

**Launch scope.** Lead intake, client book, opportunity changes, scheduling and Calendar, day-of crew assignment, job start and completion, employee roster and hours, read-only Quo conversation history, Places/manual entry, and the existing usage view.

| Journey                       | Release acceptance                                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign in and switch company    | Accounts see only assigned companies. An EcoAir-only user cannot read, export, link or modify an EcoCut record.                                               |
| Lead to booked work           | Accept with a date or leave To schedule. Calendar failures are visible and retries produce no duplicate events.                                               |
| Run and finish a job          | Pick available crew on job day, start once, record actual hours and finish once. Completed jobs can be copied for a future visit.                             |
| Find history and keep working | CRM records and chat links survive redeploy. Cached chat history remains readable during a provider outage. Manual address entry works when lookup is capped. |

**Later scope:** customer relationship shortcuts, financial calculator, invoicing, funds, expanded dashboards and performance reports. Broadcast delivery stays gated pending an explicit launch decision. Existing Broadcast code needs a server-side gate before production.

The [Finance and equipment proposal](finance-and-equipment.md) covers income, spending, maintenance and equipment lifecycle. The [contract income draft](finance-contract-income.md) details the first workflow. The owner approved phased work. The [Finance backlog](work-tracker.md#finance-implementation-backlog) records remaining tasks.

## Remaining owner decisions

- Pilot access is Charbel only. Charbel grants and revokes all future company access. Users may later request access, but a request never grants it; the request flow must prevent spam. Employee access follows the owner pilot and permission checks.
- Review the [retention and deletion choices](data-retention.md) and confirm periods, export access, and handling of provider copies for each company.
- Set a monthly budget for staging, production and applicable integrations. Current seasonal usage is about three hours per weekday.
- Confirm whether Broadcast delivery should be added as a separate gated release item.

The planning target is up to five minutes of lost work and recovery within 24 hours. The [production architecture](architecture/production-target.md) describes how to verify it.

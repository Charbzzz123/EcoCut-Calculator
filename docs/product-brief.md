# EcoCut Product Guide

**Approved product rule.** Chats in EcoCut are read-only: operators can search and read conversations and open them from client records, but cannot reply there. Client SMS may only be sent through the deliberate Broadcast workflow. Broadcast test and campaign messages can incur Quo API message-credit charges; do not send Quo texts from any other feature. Contact-record sync is a separate provider-data decision.

Status: draft for business review. Last checked against the repository: 2026-11-27. Confirmed constraints: 4–10 occasional internal users and the lowest practical operating cost. There is no Canada-only hosting or processing requirement; future tax calculations must use the applicable jurisdiction.

## Purpose and users

EcoCut is an internal operations workspace for recording leads and customers, scheduling jobs and crews, tracking employee hours, and reviewing customer conversations. Likely users are owners, managers, and field crew; their exact access needs still need confirmation.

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

The proposed default is separate customer, job, and conversation records for each company, with access enforced by the server. Example: an EcoAir-only user cannot open an EcoCut customer or conversation, even through a direct link. Confirm which staff work across companies, whether any records or calendars should be shared, and when EcoAir needs access. Resolve those questions before agreeing on permissions, data migration, and provider setup.

## Current usable scope

The app has routes for Home, Clients, Manage Employees, Start Next Job, Broadcast, and Chats. It has a Nest API and local SQLite persistence. Calendar, address lookup, email, and Quo integrations depend on external configuration. The original financial calculator, funds, invoice sequence, and undo workflow described in the [functionality catalog](app-functionality.md) are **planned scope**, not an accepted claim about the current application.

## First live-release outcome

An authorized EcoCut operator can complete the agreed lead-to-job workflow, find the resulting records after a restart, and recover from a failed external service without losing the primary record. The owner can see who changed important data and the customer conversation history linked to the job.

## Proposed release boundaries

1. **Internal pilot:** known operators, controlled data, documented backup and restore, and verified provider configuration.
2. **First production release:** server-side identity and authorization, reliable data storage and recovery, deployment pipeline, monitoring, and monitored provider integrations.
3. **Later product expansion:** financial calculator and additional reporting only after their requirements and acceptance examples are agreed.

## Product decisions to confirm

- Who uses the first release, and from which devices or locations?
- Which workflow is the launch promise: lead intake, scheduling, crew operations, conversation history, or all four?
- What information may be stored about clients and employees, and how long must it be kept?
- Which provider features must work on day one, and what is the acceptable fallback when each is unavailable? See the [provider boundary review](provider-boundaries.md).
- Which jurisdictions will the calculator support first, and what location determines the tax rules?
- What downtime and data loss are acceptable? Record target RTO and RPO before selecting storage.
- What monthly operating budget within the requested low-cost target is acceptable after quotes?
- Which features are explicitly excluded from the first release?

Until those are answered, this brief is a working hypothesis rather than a signed-off PRD. Add user journeys and acceptance examples here before expanding feature scope.

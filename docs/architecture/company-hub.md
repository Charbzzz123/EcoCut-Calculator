# EcoGrand company hub

PROD-3D adds the company picker and access administration to the deployed API and web build. The local SQLite development workflows remain available in the development build. The production hub opens company-scoped Client Book, opportunities and crew views. It supports warm-lead creation, acceptance, local booking, crew assignment, job completion and early clock-out. Other legacy screens and provider actions remain unavailable in the deployed build.

## Identity and deployment

Configure the public `ecogrand-identity.json` served at the web origin. It contains only public application settings. The checked-in file disables sign-in. Supply the approved client ID, HTTPS CIAM authority, matching known authority and delegated API scope, then enable sign-in. Register `/hub/callback` and the origin's `/hub` logout redirect with the identity provider. Configure the matching API audience and discovery URL on the server. Never put secrets in the web file.

Apply [034_company_hub.sql](../../server/postgres/migrations/034_company_hub.sql) with the migration administrator after the earlier migrations. The migration requires permission to assume `ecogrand_access_admin` and grant schema privileges. Keep the application login restricted to `ecogrand_runtime`.

Provision the EcoCut and EcoAir company records and the verified owner's identity through the controlled access administration process. As the access administrator, insert the owner's user ID into `crm_access.access_managers` after independently verifying the issuer and subject. The singleton index permits one access manager. This authority is independent of company membership. The runtime login cannot insert managers or edit memberships directly. Keep the administrative credential outside the API.

## Access requests

A verified user can request a company. A request never grants access. Duplicate pending requests are idempotent, and each user can create up to three requests in a rolling 24-hour period. The access manager can approve or deny requests and revoke active memberships. Each action is recorded in `crm_access.access_audit`. Approval grants the owner role for the pilot. Employee permissions remain pending a separate policy.

The API resolves issuer and subject from the access token. Database functions use transaction-local identity and a narrowly privileged administration role. The picker refreshes memberships from the API. Workspace changes cancel previous requests and clear displayed data and forms. Each protected data operation checks membership again.

Use **Refresh access** in the company picker to see a decision made in another session. The manager's confirmation shows the account identifier and company before access is granted, denied, or revoked. A bookmarked Client Book link checks current membership before loading records. An open Client Book clears its records and navigation when a history request is denied and the new membership check finds the user no longer has access.

## Verification

**Dashboard → Next up** and **Jobs → Next up** open the same planner. Search by client, address, service or start date. Active windows come first, then later work in start order. Missed appointments have their own list. Use To schedule for undated jobs and Runs for active work. The owner-scoped dispatch read returns a snapshot of unfinished bookings across all pages. Only the clock is requested on ordinary job lists. Both use the latest company reporting zone, defaulting to UTC.

Use **Schedule or move** to postpone work. **Move to today** suggests a same-duration gap among company bookings. It makes no reservation. Check the current and proposed times before saving. A reviewed move of a past window requires the displayed start and current revision. Migration 048 records prior windows on local moves. A calendar-linked job identifies the linked calendar as the place to manage changes. Local edits protect provider-linked bookings and work with crew history. Saving leaves employees off the clock and sends no message.

A submitted local booking stays with the original company and job when the operator switches workspaces in the same tab. Return to **Jobs** in the original company to see its status. **Check booking** opens the original job and reads the current slot before another move. After a full reload or sign-out, reopen the original job and read its current slot before saving again.

**Assign crew** checks availability over the booked duration starting now. Inactive employees are hidden. Unavailable workers are disabled with a reason. Starting early requires confirmation for a later appointment today. For missed or future-day work, move the booking first. Start job clocks in immediately and keeps the appointment. Switching company or workspace section clears unsaved crew profiles, assignment selections and run actions.

Next up uses the company’s reporting date even when the browser is in another time zone. Parallel jobs can run with separate crews. If a worker starts another job after an operator selects them, the start is blocked and the warning identifies the worker and their conflicting job.

The Jobs list returns the current calendar revision for booked work. The hub sends that revision on Start job. The server checks the revision and company-day start rules inside the company write transaction shared with booking edits. A changed or cancelled booking returns a conflict before any crew writes. Review the refreshed appointment and select crew again. Older callers and the separate development board can still submit without a revision.

### Crew and recorded hours

Create a worker in Crew. A ten-digit number is formatted for the roster. A duplicate name and phone is flagged. The profile becomes available for equipment and crew selection in the same company. It confers no login access and creates no wage or cash entry.

Open **Runs** for whole assignments with active work first. The company owner can also follow **View crew and hours** from Client Book history or Finance to one job. **Clock out [name] early** needs a reason and leaves the remaining workers on the clock. **Finish job** identifies everyone still working. If the active list changes between review and submission, the hub request fails under the company write lock. Older API callers can omit the active list. After an interrupted start, check the job’s clocks before retrying.

Crew starts and clock changes for a linked job stay with the original company and job when switching workspaces in the same tab. In the original company's **Jobs** or **Runs**, use **Check crew and hours** once the update settles. It opens the exact run and reads the saved clocks. After reloading the browser or signing out, reopen the job’s **Runs** view to see what was recorded before taking another action.

If someone changes the active crew in another tab, the original **Finish job** confirmation is blocked. Review the refreshed clocks, then open **Finish job** again to see who will be clocked out.

The owner-only [review query](../../server/src/employees/postgres-run-review.ts) pages by assignment. Its job summary spans all pages. Completed assignment clocks must match history by company, worker, job, assignment, reciprocal record IDs, start, end and hours. The raw history and hours APIs remain available for other records. See [Finance](../finance-and-equipment.md#employee-pay-and-labor-cost) for the limits of these totals.

If crew availability cannot be loaded, retry from the same start form. Clock-in still requires available crew and, for an early start, separate confirmation.

An overnight window remains due after midnight until it ends. The booking date filter uses the local start date. Crew windows may touch at either end. A conflict in the picker shows the overlapping window and its site address when available.

The [connected workflow checks](../runbooks/connected-workflows.md) describe the remaining dispatch gaps and test sequence. The [browser journey](../../server/scripts/verify-hub-dispatch.cjs) runs inside the company isolation rehearsal and follows the same job across scheduling, Finance and crew execution.

Run `npm run test:hub:e2e` for the isolated browser rehearsal and `.\scripts\local-postgres.ps1 Test -RehearseRestore` for database and API checks. The browser fixture replaces identity only in the explicit `hub-rehearsal` build. Never deploy that build. The normal production build uses real MSAL and the server's Entra verifier.

The rehearsal covers synthetic sign-in, company switching with a late response, access requests, approval, revocation, rate limits, client history, local booking and crew assignment and completion. Live Entra redirects, hosted TLS, actual company provisioning and provider integrations remain deployment checks. Final isolation testing stays under PROD-3E.

## Client Book filters

The Client Book filters by relationship, open opportunities, To schedule and service or job type. Filters apply before pagination and the matching count covers the whole result. Service search matches any opportunity for the client. Open and To schedule filters can match different opportunities. Clear filters restores the full company directory.

The company picker stays available while the current Client Book checks access and loads a filtered result. Switching company opens its unfiltered directory. Back and reload restore the filters from the company URL and run a fresh search for that company.

In **Client Book**, open **View history** and choose **Add opportunity for this client** to create repeat work. The selected profile supplies the contact details. Edit the job site for this opportunity without changing the client's address. The new opportunity opens in Jobs with its own history entry. Prior contracts, payments and hours stay with their original jobs.

If a warm lead matches multiple profiles, choose the correct client in **Client Book → View history** and add the opportunity there. Search results show contact details to distinguish clients who share a name or address. The relationship picker also shows the selected client’s contact details in the confirmation. Changing a referrer or household keeps each client’s existing job history.

In **Jobs**, use **Mark not proceeding** on an open opportunity that will not go ahead. It stays in the client's history and appears under **Not proceeding**. **Reopen opportunity** brings it back to the open queue. Booked, running and completed jobs keep their existing protections. To schedule new work for the same client, add an opportunity from Client Book and book it separately.

## Company dashboard

The owner opens the dashboard from the company card or workspace navigation. It shows current open opportunities, accepted jobs still to schedule and configured low-stock items from the selected company. Finance and Inventory links open the same company workspace. Loading and failure states keep counts hidden until the request succeeds. Financial estimates and unfinished metrics remain hidden.

The local rehearsal verifies the counts against synthetic changes and checks workspace switching through the production API module. The legacy local home no longer displays sample figures.

Current work uses responsive quick-stat cards based on the former hero metric design. Open opportunities links to open work. To schedule links to accepted work without a booking or completed execution. Both filters apply before pagination. Choose All jobs to clear them. The stock card opens the company's stock view. Counts remain hidden during loading and on failure. Trends are omitted until comparable historical data is available.

Saving a warm lead opens its scoped job detail even if its ID sorts onto another page. Retry unchanged details in the same form to reuse the submission key. The detail link retains the originating filter and page. Acceptance from Open opportunities and booking from To schedule keep the affected job visible while it leaves the filtered list. Confirm the customer and address in the editor, then review the saved time in the company reporting zone. The detail request opts into the booking revision for dispatch. The default response is unchanged.

## Client follow-ups

Due today and Overdue use the company reporting date returned by the follow-up queue. Refresh to pick up a new company day.

Owners can set one next action and due date per open opportunity or accepted job awaiting scheduling. Notes are optional. The queue offers due-today and overdue filters using the browser's local date. Load more opportunities to search additional pages. Completing or rescheduling a follow-up preserves its earlier details in the history. No messages are sent.

PostgreSQL stores append-only events with a revision and request ID. Repeated requests return the original result, and stale edits are rejected. The company transaction checks membership on every request. Migration 041 adds the event table with owner-scoped row security. The default SQLite app remains unchanged.

Verify with `verify-follow-ups.cjs` in the disposable PostgreSQL rehearsal and `e2e-hub/follow-ups.spec.ts` for the simulated browser journey.

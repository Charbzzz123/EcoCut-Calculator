# Work tracker

**Returning customer queue — local rehearsal complete.** CRM-12 covers restart, logical restore and mobile checks. BRAND-1 still waits for the stable hub and PROD-8.

**Current focus — connected workflow verification.** Run the local checks below using synthetic records. FIN-14 remains parked for Charbel's [desktop and mobile walkthrough](finance-and-equipment.md#owner-pilot-acceptance-example) before the final PROD-5 candidate.

[Completed work and local evidence](history/0003-work-tracker-2026-12-16.md) · [Earlier PostgreSQL progress](history/0002-prod-4e-progress-2026-12-10.md) · [Roadmap](production-roadmap.md) · [Release checklist](release-checklist.md)

## Connected workflow verification

Use the [step-by-step cases and evidence rules](runbooks/connected-workflows.md). These are development checks feeding PROD-7B/C. Repeat affected journeys after changes and keep the full PROD-7D playthrough at the end.

| ID | State | What to verify before closing |
| --- | --- | --- |
| QA-1 | In progress | Access requests, denied links, revocation, company switches with drafts and delayed responses. Verify form state and both companies' stored records. |
| QA-2 | In progress | Lead → acceptance → schedule. Reconcile dashboard counts, Client Book, repeat jobs, duplicate contacts, referrals, household links and eligibility in Finance. |
| JOB-FIND | Implemented locally | Dashboard cards filter matching work before pagination. Lead creation and same-form retry open the exact record. Return to the prior queue and page. See the mobile and PostgreSQL evidence below. |
| QA-3 | In progress | Recheck 3a–f across company zones, parallel crews, active shifts and provider-linked bookings with fakes. Verify reminder handling and the separate development board. |
| JOB-PLAN | Implemented locally | Dashboard and Jobs → Next up rank appointments across pages. Review moves, recover missed slots and check availability before clock-in. See the [dispatch cases](runbooks/connected-workflows.md#qa-3--what-should-i-start-next) and evidence below. |
| QA-4 | In progress | Trace new staff through Inventory, crew selection, conflicts, clock-out, actual hours and history. Keep approved pay integration under FIN-17. |
| QA-5 | In progress | Follow one job through contract, receipts, bills, cash count, transfers, stock, equipment and corrections. Reconcile exact amounts and test duplicate saves. |
| QA-6 | In progress | Check follow-ups, repeat bookings, restrictions, recurring tasks, customer reports, read-only Chats and provider failures with fakes. |
| QA-7 | In progress | Record screen-level desktop, mobile and keyboard results, error recovery and restore comparisons. Retest fixes in adjacent workflows and refresh the route inventory. |
| QA-8 | In progress | [Audit business processes and automation](runbooks/connected-workflows.md#qa-8--business-process-and-automation-audit) alongside QA-1–7. Follow a real operator objective across screens. Identify missing links, unnecessary re-entry and decisions needing confirmation. Test exceptions and corrections. Keep final review under PROD-7D. |

### First local findings

- JOB-FIND and QA-8 · Walked through EcoCut using synthetic responses on desktop and at 390 px. Open opportunities showed two matching jobs. Saving a lead opened its detail. Acceptance left two open and raised To schedule from two to three. The mobile booking form originally sat above a different customer with no selected name. Added the selected name, site and focus, then booked the third job and checked it left the queue. Switching to EcoAir cleared the queue and applied EcoAir branding. The 320 px check exposed extra navigation wrapping. Broader mobile navigation remains QA-7.
- JOB-FIND · [Browser regression](../e2e-hub/job-find.spec.ts) covers a dropped reply, same-key retry, reload and return to the second filtered page. [PostgreSQL rehearsal](../server/scripts/verify-hub-dispatch.cjs) compares paginated unique IDs to both dashboard totals through creation, acceptance and booking. Repeat interrupted saves after leaving the form and handoffs between two operators under QA-8.

- QA-3f · An in-memory service check accepted a stale start after another editor moved a booking 30 days out. Cancelled, open and inactive-worker cases were rejected. The hub now supplies the displayed booking revision and the PostgreSQL transaction rejects changes before clock-in. Keep testing stale edits on the separate development board, which does not send that revision.

- QA-1 through QA-5 · [Chromium with disposable PostgreSQL](../server/scripts/verify-hub-dispatch.cjs), synthetic owner. A warm lead raised Open by one. Acceptance shifted it to To schedule. Booking restored both counts. Client Book found the same ID as a lead then a customer. Robin appeared in Inventory and crew selection. Moved a local booking out 30 days on desktop and back at 390 px, with no hours before start. Started and finished, matched hours to history and verified CAD 450 still outstanding. Cash entry counts and the other company's job, worker, hour and contract counts stayed unchanged. The test follows pagination when needed.
- QA-6 and QA-7 · The local PostgreSQL run also exercised scoped callback outcomes, reminders, retention metrics, CRM restart and logical restore. The dispatch run exposed incomplete report fixtures. Keep synthetic job IDs and forms consistent across suites. A restored full operating day and the remaining screen matrix still need separate evidence.

- QA-1 · With two owner memberships, the picker could show the first company while the title and records belonged to the second. Bind selection to the active company as options render. Regression checks now compare the selected value after the new workspace loads.
- QA-1 and QA-4 · In Chromium, switch EcoCut → EcoAir with a draft worker, selected crew or open clock-out dialog. The previous company's details remained on screen. Cleared these drafts on company or section change. All three [regression cases](../e2e-hub/workspace-drafts.spec.ts) passed with simulated responses. No cross-company database write was demonstrated.
- QA-3 · A simulated rejected start refreshed the list and erased the warning. The warning now survives refresh. The hub checks the displayed revision and company day at dispatch. Review the prior window before moving a missed appointment.
- JOB-PLAN · In the synthetic EcoCut desktop and 390 px walkthrough, a busy employee was initially selectable on a booking a month away. Rechecked after the fix. Next up put current work first, followed by later appointments. Cancel left the July appointment alone. Saving the suggested June window kept the duration and required separate crew selection. Two conflicts were disabled with site and times. Tab reached early confirmation, and changing to Missed cleared the draft. [Browser regression](../e2e-hub/job-plan.spec.ts) and [clock tests](../src/app/features/hub/job-plan.spec.ts) cover the flow, adjacent shifts and clock changes.
- JOB-PLAN · The [disposable PostgreSQL journey](../server/scripts/verify-hub-dispatch.cjs) exercises a 30-day move, missed recovery and stale dispatch. It checks prior booking history, no hours before clock-in, the same client and contract, and the other company's counts. Suggested gaps use local company bookings. Parallel crew planning, live providers and automatic customer updates remain outside this check.
- QA-7 · Chromium, simulated EcoCut Jobs, one worker. Enter opened Assign crew and Space selected the worker. No horizontal overflow at 1440, 390 or 320 px. At 390×844, navigation took three rows and Start job fell below the fold. Retest the button hierarchy, keyboard focus and visibility with long lists. Inspect loading versus empty crew, similar labels in Runs and the development logo size warning.

## Production readiness — next work in order

Read down for the default build order. Start independent decisions and test setup now. P0 blocks real data, P1 improves readiness, P2 is deferred. PROD-3 and PROD-4 are milestones. Schedule their children only. Use fictional data until the owner authorizes cutover in PROD-8.

1. Finish local workflow migration (4E.1–5) while confirming access, privacy and operating limits.
2. Enforce access and build the company hub (3C–D). Integrate the eight Finance and Inventory tasks below, with isolation (3E) before final acceptance (FIN-14).
3. Finish deletion, Home and staging checks. Rehearse the release on Linux, review the whole app and cut over for the owner alone. Beta begins after pilot sign-off.

### Parallel decisions and preparation

| ID | Priority | Task and status | Depends on | Done when |
| --- | --- | --- | --- | --- |
| PROD-1 | P0 | Scope recorded in the [product guide](product-brief.md). Charbel alone pilots and owns support. | — | Record final operating thresholds and recovery owners. Keep Broadcast delivery off unless separately approved. |
| PROD-2 | P0 | Provider/data-flow research recorded. **Blocked before real data:** company-specific privacy review and actual provider account checks are not complete; the responsible person and account terms/regions still need confirmation. This does not block synthetic development. | — | Name privacy-responsible persons, verify actual accounts/contracts/regions, complete applicable assessment and agreements, and confirm quotas/secrets/fallbacks |
| PROD-1A | P0 | Approve [retention rules](data-retention.md) per company | PROD-2 provider evidence | Record periods, legal holds, exports, backups, provider copies and exceptions for client, financial, employee and asset histories. |
| ADDR-1 | P0 | Address provider rollout | PROD-2 account checks | **In progress 2026-12-02.** Added fail-closed per-attempt caps (1,000/month by default) and an explicit manual-entry fallback across client, job, and employee-history forms. Automated tests use the provider-disabled config; no live Google calls were made. Still verify the Cloud key restrictions, project-wide quota/usage, and cost before launch. |
| SEC-3B | P1 | In progress: CI pins Node 24.22.3 and npm 11.19.1. Angular 22 and Jest 30.5.2 upgrades pass Windows checks. Scoped server dependency overrides clear its audit. See the [toolchain plan](toolchain-upgrade-plan.md) | Independent | Align CI on Node 24, prove clean installs and native SQLite on both OSes. Isolate Angular and server upgrades. Record remaining advisories and resolve release blockers before PROD-7. |

### PROD-4 storage migration slices

PROD-3B (identity schema) and PROD-4A–D (address, entries, crew and communications imports) passed locally. PROD-4E passed locally. Use the [migration plan](architecture/postgresql-migration-plan.md) and [local PostgreSQL runbook](runbooks/local-postgres.md). Reuse existing scoped services and test screens. Check for implemented paths first and close a row with evidence if it already passes.

| ID | Depends on | Exit test |
| --- | --- | --- |
| PROD-4E.1 | PROD-4A–D | Passed locally. [Client Book rehearsal](runbooks/local-postgres.md#client-book-restart-rehearsal) covers lead, acceptance, scheduling, rescheduling and Nest restart. API tests cover stale edits, rollback and company isolation. |
| PROD-4E.2 | PROD-4E.1 | Passed locally. [Crew restart rehearsal](runbooks/local-postgres.md#crew-restart-rehearsal) covers assignment at start, overlap rejection, early exit, completion retries and reconciled hours and history. |
| PROD-4E.3 | PROD-4E.2 | Passed locally. [Calendar and address checks](runbooks/local-postgres.md#calendar-and-address-checks) cover quota fallback, local booking changes and sales reopening, stale and unrelated events, confirmed conditional cancellation, timeouts and retries with fakes. |
| PROD-4E.4 | PROD-4E.3 | Passed locally. [Communications rehearsal](runbooks/local-postgres.md#scoped-communications-writes) verifies scoped sync, signed replay, quota reservations, rollback and held history with synthetic data. |
| PROD-4E.5 | PROD-4E.4 | Passed locally. [Route inventory](architecture/pilot-route-inventory.md) and [cutover rehearsal](runbooks/local-postgres.md#reconcile-and-restore-the-pilot-stores) cover repeat import, scoped writes, company summaries, export and logical restore. Production cutover remains gated. |

For each row use disposable PostgreSQL, two companies, API integration tests and Playwright for affected screens with real local API responses. Record commands, outcomes and exclusions. Close local PROD-4E after .5. Hosted recovery, real identity and provider checks have separate gates below.

### PROD-3 company identity and access order

| Order | ID | Status | Task | Depends on | Acceptance |
| ----- | -- | ------ | ---- | ---------- | ---------- |
| 1 | PROD-3A | Parallel, password and API token tested | [Test tenant](runbooks/entra-external-id-test-setup.md) | Test accounts only | Verify billing and actual MFA enforcement with a test account and sign-in evidence. Confirm supported authenticator TOTP or record a blocker. Keep SMS off. Test invalid and expired tokens and logout. |
| 2 | PROD-3B | Completed locally | Company, identity and membership schema | — | Existing basis for 4A–D and FIN-10. |
| 3 | PROD-3C | Passed locally. [Company API authorization](architecture/company-api-authorization.md) covers deployed route boundaries, verified identity, membership, revocation and restricted PostgreSQL access. Live deployment verification remains open. | Enforce identity, membership, and company scope on the API | PROD-3A, PROD-3B, PROD-4E.5 | Disable test identities in deployed builds. Every private read/write, search, export, linked record, webhook, and background job uses verified identity and active membership; role/company headers are ignored; pooled DB connections cannot leak the prior request's company context; revocation takes effect on the next protected request. |
| 4 | PROD-3D | Passed locally. [Company hub](architecture/company-hub.md) covers sign-in, workspace switching, access requests and restricted administration. Live Entra and deployment configuration remain unverified. | Add the EcoGrand CRM hub and company picker | PROD-3C | Replace the temporary login page with accessible sign-in, retry, access pending, denial and sign-out states. Show every company the signed-in user can access, including when they have just one. EcoCut keeps its branding and existing workflow. Add EcoAir as a separate workspace. Switching clears old data, caches, and in-flight requests. Only Charbel can grant or revoke membership. Each user can have one pending request per company. Requests are rate-limited and audited. Only an approved membership grants access. |
| 5 | PROD-3E | Passed locally. [Company isolation](architecture/company-isolation.md) covers production API routes, forced row security, revocation, pooled connections, synthetic background sync and browser switching. | Prove company isolation before real-data pilot | PROD-3C, PROD-3D, FIN-13, INV-3 | Start tests at 3C. Final two-company tests prove allowed and denied reads/writes/search/exports/links with a disposable PostgreSQL database and production-like runtime role; include revocation, background work, pooled connections, and browser switching. Use synthetic records. No real-data pilot before evidence passes. |

## Finance implementation backlog

FIN-1 approved. FIN-2–7 cover balance rules and synthetic contracts, expenses, equipment and payroll. Reuse them where applicable. [Finance and Inventory examples](finance-and-equipment.md) define linked records. Each amount has one source entry with links back to its job, asset or bill. Keep common actions visible and advanced options under More. Always surface current balances, overdue warnings and consequences.

### Owner pilot (alpha)

Start FIN-10 with fictional data alongside 4E. Build each following task through database, API and UI with company and owner checks. Test totals, retries and denied access at each step.

| ID | Depends on | Acceptance example |
| --- | --- | --- |
| FIN-10 | FIN-2, PROD-3B | [Design approved](architecture/finance-pilot-records.md). Disposable PostgreSQL probe and logical restore passed for accounts, transfers, duplicate bills and company isolation. Define company-owned PostgreSQL accounts, contract terms, bills, payment allocations, expenses and inventory links. Use exact CAD cents, date, actor, retry key and linked corrections. Reject cross-company references and concurrent duplicate submissions. Verify migrations and restore. |
| FIN-11 | FIN-10, FIN-3, FIN-4, PROD-3D | Passed locally. [PostgreSQL owner workflow](finance-contract-income.md) covers contracts, payments, refunds, write-offs, corrections, cash activity and restore. An accepted job links to one confirmed contract. From Finance or client history, find completed jobs with unpaid balances across seasons. Confirm the job date, service and balance before applying payment. A deposit and a later payment update only that contract once. Cash activity uses the payment date and the job stays completed. Derive partial, overdue, paid, overpaid and refund states from dated entries. Keep secondary filters and cancellation history under More. Preserve prior terms. Require a reason and history for any approved write-off. |
| INV-1 | FIN-10, FIN-6, PROD-3D | Passed locally. [PostgreSQL equipment register](finance-and-equipment.md#postgresql-equipment-register) covers categories, items, assignments, status history, isolation and restore. Home and Finance open the same Inventory register. Owners create company categories and items, edit optional details under Advanced (including employee assignment), see age when known and find unassigned tools. Sold and retired items remain searchable. |
| FIN-12 | FIN-10, FIN-5, INV-1 | Passed locally. [Supplier bills and expenses](finance-and-equipment.md#postgresql-supplier-bills) support paid expenses, partial settlement, linked reversals, provider invoice reconciliation and cash activity. Enter a paid expense or upcoming supplier bill with category, due date, reference and optional job or asset. Show due soon, overdue and remaining amounts. Partial settlement changes cash once. Link actual provider charges once per invoice, separating estimates from booked expenses. Reconcile charges including Quo messaging/API, email, Places, Entra and hosting to usage estimates. |
| FIN-13 | FIN-11, FIN-12 | Passed locally. [Daily cash and accounts](finance-and-equipment.md#postgresql-daily-cash) covers split tenders, transfers, owner movements and counted cash. Track physical cash separately from bank and card accounts. Record opening amounts, methods, split tenders, transfers, owner movements and counted cash with explained variances. Transfers never count as income or expense. The daily Finance view drills into receipts, payments, upcoming bills, customer balances and actual spending. |
| INV-2 | INV-1, FIN-12, FIN-13 | Passed locally. [Equipment lifecycle](finance-and-equipment.md#postgresql-equipment-lifecycle) covers linked costs, service, downtime, sales, receipts and corrections. Link purchases and repairs to one cost each. Log free service, simple next-service dates and downtime. Retirement stops reminders. Sales track agreed price and later receipts separately. Verify correction history. |
| INV-3 | INV-2 | Passed locally. [Stock movements](finance-and-equipment.md#postgresql-stock-movements) cover PostgreSQL and browser rehearsal. Record opening quantities, receipts, use, returns and explained adjustments by item and unit. Block duplicate or concurrent over-issue. Show low stock. Link usage to a job or repair without repeating the purchase. |
| FIN-14 | FIN-13, INV-2, INV-3, PROD-3E | Company branding and mobile navigation updated after owner feedback. Acceptance remains open. Run the [owner pilot acceptance example](finance-and-equipment.md#owner-pilot-acceptance-example) through desktop and mobile browsers backed by PostgreSQL. Verify denied access, retries, restart and restored balances. Feed evidence into PROD-7 and PROD-7B before PROD-8. Repeat company isolation on all new routes and links. |

## Returning customers and reminders

[Plan and call examples](customer-retention.md). Complete each row and its tests before the next. Keep staging and release gates independent.

| ID | Story | Acceptance check |
| --- | --- | --- |
| CRM-4 | Passed locally. [Contact preferences](customer-retention.md#one-client-three-different-questions) record confirmed changes and reasons, with channel suppressions preserved. As an owner I can stop outreach from a client record. | Confirm and audit restrictions and reinstatement. Respect channel opt-outs and company boundaries. Incoming bookings remain possible. |
| CRM-5 | Passed locally. [Reminders](customer-retention.md#everyday-reminders-and-settings) support scoped tasks and callbacks, revision checks and review after restriction. I can set one callback with a date and note or a standalone reminder. | Snooze and complete from the hub. A linked CRM-3 action appears once. A new restriction suppresses a pending call. |
| CRM-6 | Passed locally. Named seasons and paginated completion-date previews are available in Reminders. I can configure seasons and preview returning customers. | Match actual completions by date and service across pages. Show exclusion reasons and handle year-round operation. |
| CRM-7 | Passed locally. [Seasonal callbacks](customer-retention.md#seasonal-callback-rounds) freeze eligible clients, retain outcome corrections and schedule bounded retries. I can work through a seasonal list and record outcomes. | Save, advance and resume. Test retry limits, next season, correction and simultaneous edits without losing history. |
| CRM-8 | Passed locally. [Callback work](customer-retention.md#repeat-work) links matching opportunities and local bookings with retry protection. | PostgreSQL and Chromium cover inbound bookings, cancellation review, overlapping lists, shared phones and unrelated services. |
| CRM-9 | Passed locally. [Bulk and recurring tasks](customer-retention.md#bulk-and-recurring-tasks) support preview, retry, future edits and owner assignment. | Verify scoped selection changes, duplicate requests, date boundaries, stopping repeats and authorized assignment. |
| CRM-10 | Passed locally. [Dashboard activity](customer-retention.md#dashboard-activity) shows due tasks and inactivity reviews. | Verify company-specific thresholds, default 12 months, disabled reviews, date boundaries and counts across pages. |
| CRM-11 | Passed locally. [Returning customer report](customer-retention.md#returning-customer-report) compares unique completed clients and callback progress. | Reconcile period boundaries, service filters, corrected attempts and independent bookings. |
| CRM-12 | Passed locally. [Recovery rehearsal](customer-retention.md#recovery-rehearsal) checks saved workflows after restart and logical restore. | Synthetic PostgreSQL verifies restrictions, company isolation, revocation and concurrent retries. Chromium covers desktop and mobile flows. Client Book, CRM-3 and booking regressions passed. Hosted recovery remains open. |


## In Progress / Backlog

### Staging and first release

| ID | Priority | Task and status | Depends on | Done when |
| --- | --- | --- | --- | --- |
| PROD-1B | P0 | In progress. [Local active-run guard](data-retention.md#local-active-run-guard) protects whole-client deletion in the legacy service. Remaining deletion and recovery work awaits policy and provider decisions. | PROD-1A policy approval, PROD-2 provider checks, PROD-3E | Reject whole-client deletion during an active run. Preserve required records and other companies' data. Track provider cleanup, reimport prevention and restore reconciliation. |
| HOME-2 | P1 | Implemented locally: restored responsive quick-stat cards on each company dashboard. Recover the card design from commit 42e7533b^ (hero metrics and metric-card components). | HOME-1, BRAND workspace styling | Show scoped EcoCut or EcoAir counts with compact labels and prominent values, responsive cards and links to relevant work. Preserve loading, error and empty states. Show trends only with verified comparison data. Verify company switching and mobile layout with synthetic data. |
| HOME-1 | P0 | Passed locally. [Company dashboard](architecture/company-hub.md#company-dashboard) shows scoped work and low stock counts, with Finance and Inventory shortcuts. | PROD-3D, INV-1 | Verify Finance and Inventory shortcuts. Hide unfinished metrics. No sample financial or job totals appear as live business facts; each displayed metric has a defined source and empty state |
| PROD-5 | P0 | Set up staging, benchmark regions and prove release pipeline | [Local staging preparation](runbooks/staging-preparation.md) records artifact, identity, routing and recovery gaps. Prepare in parallel within approved spend. Final candidate requires PROD-1B, HOME-1 and FIN-14 | Same artifact passes CI and staging, billing works, region chosen from measurements, DNS/HTTPS and session checks pass, and rollback is rehearsed |
| PROD-5A | P0 | Queued: verify Windows development and Linux staging compatibility | PROD-5 candidate | Run the same PostgreSQL migration and reconciliation fixtures locally on Windows and in Linux CI. Deploy the candidate artifact to Linux staging with the intended managed PostgreSQL configuration. Verify startup, sign-in and access, representative reads and writes, and backup, restore and rollback. Record the versions and comparison before PROD-7 launch verification. |
| PROD-6 | P0 | In progress. [Local health probes](runbooks/staging-preparation.md#api-health-probes), [Places usage alerts](provider-boundaries.md#local-usage-alerts) and [offline usage review](provider-boundaries.md#offline-usage-review) added. Hosted alerts, cost controls and provider evidence remain open. | PROD-1, PROD-2, PROD-5, FIN-12 | Track Azure/Entra usage and free allowances, Cloud Run, Neon, Quo and Places with reset dates, freshness, thresholds and estimated vs billed spend. Display unavailable readings as unknown. Verify alerts and hard stops separately. Quotas, per-key limits across replicas and backup freshness tested. Operator and incident response assigned |
| PROD-7 | P0 | Verify launch journeys and integrations | PROD-5A, PROD-6, ADDR-1, security review | Repeat isolation and FIN-14 on staging. Playwright and staged provider checks cover leads through completed jobs, read-only Chats, company switching, and provider outage fallback. Broadcast delivery is gated |
| PROD-7B | P0 | Queued: review UI and UX across the whole app before the owner pilot | PROD-7 and stable staging workflows | Walk through all in-scope screens with synthetic data on desktop and mobile. Check navigation, company switching, forms, loading/empty/error states, keyboard use, readability, and recovery from mistakes. Record screenshots and repro steps, fix launch blockers, and rerun affected Playwright journeys. |
| PROD-7C | P0 | Final end-to-end workflow and integration review | PROD-7, PROD-7B, FIN-14 and stable staging workflows | With synthetic data, trace a job from creation through scheduling, completion, finance, inventory usage and reporting. Verify linked records appear automatically wherever appropriate, without duplicate entry. Check company switching, permissions, retries, corrections and recovery. Record gaps, fix blockers and rerun desktop and mobile journeys before owner sign-off. |
| PROD-7D | P0 | [Final hands-on exploratory testing](runbooks/exploratory-testing.md) | Implementation complete, PROD-7, PROD-7B, PROD-7C | Exercise every in-scope screen and connected journey with synthetic data on desktop and mobile. Explore edge cases, record evidence and defects, fix blockers and retest before owner sign-off. |
| PROD-8 | P0 | Owner pilot and cutover | PROD-7, PROD-7B, PROD-7C, PROD-7D | Obtain [release sign-off](release-checklist.md) before import. Freeze source writes, back up, reconcile, smoke test and roll back on mismatch. Record pilot outcomes and obtain owner acceptance before expanding access. No employee access yet. |

### Beta and later

After PROD-8. These items do not delay the pilot. Fix any safety or access blocker found during review before release.

| ID | Timing and dependency | Done when |
| --- | --- | --- |
| ACCESS-1 | After owner acceptance and permission tests | Enable approved employees per company. Verify revocation and deny private Finance and pay data to unauthorized roles. |
| FIN-8 | Beta after FIN-14 | Split one receipt across jobs, assets and overhead. Allocations must equal the source amount. Settle employee reimbursements once. |
| FIN-8A | Beta after FIN-12 | Generate recurring bill drafts once per period. Allow skip, edit and stop without changing prior payments. |
| FIN-15 | Beta after FIN-12 and private storage review | Save company-private bill PDFs and photos. Verify access, retention, duplicate detection and recovery. Compare embedded text and local French/English OCR against manual entry. Confirm drafts before posting. Evaluate an optional authenticated ChatGPT draft action with cost and privacy review. Never auto-post. |
| FIN-16 | Beta after FIN-13 | Preview Wealthsimple CSV, match existing entries, review exceptions and prove reimport adds zero duplicates. Evaluate optional read-only Plaid sync after checking account coverage, pricing, revocation and consent. |
| FIN-8B | Beta after FIN-8 and FIN-16 | Reconcile monthly balances and export traceable accountant records. Show unresolved differences and preserve corrections. |
| FIN-17 | Beta after FIN-7 and FIN-13 | Reconcile protected payroll summaries, approved hours and historical rates. Record employer costs, net pay and remittances separately. Test restricted access and corrections. |
| FIN-9 | Beta after FIN-8, FIN-17 and INV-3 | Show job revenue less approved labor, materials used and other direct costs. Keep cash received separate. Flag incomplete totals. Compare seasons and equipment costs. |
| FIN-18 | Beta after FIN-13 | Compare category budgets to actuals. Forecast upcoming cash from scheduled bills and collections. Label assumptions and add optional performance graphs. |
| INV-4 | Beta after INV-3 | Add warranty follow-ups, locations, custody and return, meter reminders, stock transfers and reorder suggestions. Preserve history through count corrections. |
| FIN-19 | Later after FIN-8 | Review recurring contracts, invoice numbering, tax automation, financing, PRF and owner balances with the owner and bookkeeper before automating. Test each approved rule separately. |
| INV-5 | Future after INV-4 and FIN-9 | Evaluate QR scanning, purchase orders, documented equipment lending and repair-versus-replacement forecasts when usage history justifies them. |

| ID | Priority | Task and status | Depends on | Done when |
| --- | --- | --- | --- | --- |
| CRM-2 | P1 | Passed locally. Client Book filters cover relationship, open opportunities, scheduling and service search, with scoped counts and pagination. | PROD-3E | Filter by relationship, open opportunities, To schedule, and service/job details; counts and empty states match the filtered results; filters are keyboard accessible and clearable |
| CRM-3 | P1 | Passed locally. [Client follow-ups](architecture/company-hub.md#client-follow-ups) provide one next action per opportunity, due dates, notes and retained history. | CRM-2, agree follow-up fields before migration | Operators can set a next action and due date, see due/overdue work, complete or reschedule it, and retain context notes; no customer messages are sent |
| UX-DIALOG | P2 | Passed locally. Themed action dialogs cover deletion, status changes, job completion, clock-out, access review and entry discard. | Reuse Add Entry dialog pattern | Delete, status, job completion, clock-out and related note flows use consistent dialogs with clear consequences, focus handling, keyboard support, validation, and cancel paths |
| UX-SUMMARY | P2 | Passed locally. Client Book summary uses balanced responsive columns and highlights only nonzero actionable counts. The PostgreSQL opportunity rehearsal verifies an accepted job without a date. | CRM-2 | Summary cards remain balanced on desktop and mobile; zero values do not look like warnings; demo fixtures include a genuinely accepted job awaiting a date |
| PROD-9 | P2 | Passed locally. [Customer relationships](customer-relationships-design.md) support one household and one referrer per client, owner corrections and audit history. | CRM-2 | Scope referrals and reciprocal household links, independent contacts and shared addresses within one company. Set acceptance examples before coding |
| BRAND-1 | P2 | Rename repository and local folder for EcoGrand | Stable hub, PROD-8 | Inventory remotes, CI, scripts, deployment paths and local data first. Document rollback and verify clean build and startup without changing EcoCut branding. |

UX-DIALOG and UX-SUMMARY carry the December 3 UX-15 and UX-16 findings. The December 7 review reused those numbers for different, completed work.

**Last priority — FIN-20.** Optional EcoGrand owner dashboard. Require authorization for every included company, reconcile internal transfers and show source totals separately. Requires FIN-9 and verified multi-company permissions.

# Exploratory application testing

PROD-7D is the hands-on testing session before the owner pilot. Run the final session after implementation is complete and the staging workflow and UX reviews are stable. Record the tested commit. Any later code or configuration changes invalidate affected results and require regression testing on the new release candidate. Keep running focused tests throughout development. Use fictional companies, people, jobs and amounts. Keep provider delivery disabled and use disposable databases.

## How to run

Start from the [connected workflow cases](connected-workflows.md) and their open defects. Repeat those checks on the release candidate, then explore unscripted combinations using the scenario inventory below.

1. Record the commit, environment, browser, viewport, company, role and starting fixture state.
2. Walk each scenario on desktop and mobile. Use keyboard navigation for at least one pass. Observe loading, empty, error and retry states.
3. Compare the visible result with the API and persisted records. Reload, switch companies and reopen the record to confirm the result persists.
4. Explore variations and unexpected sequences. Include two tabs, rapid clicks, interrupted requests, stale forms, invalid dates and partial completion.
5. Record each result as passed, failed or blocked with reproduction steps, expected and actual behavior, evidence and a linked fix. Retest fixes and related journeys.
6. Continue until every in-scope screen and connected journey has evidence. Record remaining gaps and obtain owner review before cutover.

## Scenario inventory

| Journey                | Expected behavior and variations                                                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in and access     | Authorized users see their companies. Denied, revoked and expired sessions cannot read or change protected records. Retry sign-in and switch during a slow request.     |
| Client and opportunity | Create a fictional client and opportunity. Client Book and history show the same linked records. Exercise duplicate submission, shared contact details and corrections. |
| Scheduling and crew    | Schedule an accepted job. Calendar and crew views show the same job. Try conflicting edits, cancellation, rescheduling and completion with missing assignments.         |
| Finance                | Confirm a contract from the job, record partial and split payments, reverse a mistake and inspect balances and history. Retry a payment and verify it is recorded once. |
| Inventory              | Register equipment and stock, link repair costs and job usage, return unused stock and test over-issue. Finance shows linked expenses once.                             |
| Retention              | Record a callback, restrict contact, verify pending outreach is held, correct an outcome and check report counts. Incoming work remains possible.                       |
| Communications         | Check read-only history, opt-outs, blocked delivery and simulated provider outages. No live messages or provider charges.                                               |
| Isolation and recovery | Switch companies with shared contact details. Try direct links to another company. Restart and restore a disposable backup, then compare linked records and totals.     |
| Usability              | Check labels, focus, touch targets, narrow screens, long names, empty lists, validation and cancellation. Confirm actions explain their consequences.                   |

## Coverage record

Maintain a run sheet with scenario, variation, company, role, device, result and evidence. Keep screenshots and logs free of credentials and real personal data. Prioritize data loss, duplicate money movements, unauthorized access and broken links as release blockers. Recheck related views after each fix.

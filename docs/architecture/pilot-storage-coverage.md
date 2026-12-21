# Pilot storage coverage

This is a source inventory for PROD-4E.5. The normal API and the synthetic PostgreSQL API coexist. PostgreSQL routes require the synthetic pool; their presence does not switch the normal UI or authorize production data.

| Workflow                                   | Normal store                                                                         | PostgreSQL implementation and evidence to inspect                                                                                                                                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client Book, leads, opportunities, booking | entries.db via entries.repository.ts                                                 | postgres-clients.controller.ts and postgres-entries.controller.ts; scripts/verify-opportunity-creation.cjs, verify-booking-confirmation.cjs and [Client Book restart rehearsal](../runbooks/local-postgres.md#client-book-restart-rehearsal) |
| Calendar and linked events                 | entries.db for local bookings and event links; external calendar for provider events | postgres-company-calendar.controller.ts, postgres-local-calendar.ts and postgres-google-booking-cancellation.ts; scripts/verify-local-calendar.cjs and [Calendar checks](../runbooks/local-postgres.md#calendar-and-address-checks)          |
| Crew, hours and history                    | employees.db plus entries.db execution data                                          | postgres-job-runs.controller.ts and postgres-job-runs.service.ts; [crew restart rehearsal](../runbooks/local-postgres.md#crew-restart-rehearsal)                                                                                             |
| Address suggestions and validation         | address-usage.db for monthly counters; external provider for results                 | postgres-address-usage.controller.ts and postgres-addresses.repository.ts; addresses.repository.spec.ts and scripts/verify-browser-address.cjs                                                                                               |
| Chats and client links                     | communications.db chat tables                                                        | postgres-communications.controller.ts, postgres-chat-reads.spec.ts and postgres-chat-client-links.ts; normal sync/webhook routes remain in communications.controller.ts                                                                      |
| Broadcast and suppressions                 | communications.db state                                                              | postgres-held-dispatches.controller.ts and postgres-suppressions.controller.ts; communications.repository.spec.ts                                                                                                                            |
| Reconciliation                             | four source databases and PostgreSQL company records                                 | postgres-reconciliation.controller.ts and scripts/verify-postgres-reconciliation.cjs                                                                                                                                                         |

Paths in this table are relative to server/src and server where prefixed scripts/. Normal route controllers remain entries, calendar, employees, addresses and communications. Normal Chats sync and signed webhooks persist through communications-chats.repository.ts; Broadcast dispatch and delivery callbacks use communications.repository.ts. Provider sending workers must remain disabled in rehearsal. Review each route decorator and worker before declaring coverage complete.

## Remaining evidence

- 4E.4 [Scoped communications writes](../runbooks/local-postgres.md#scoped-communications-writes) verify synthetic sync pages, signed replay, quota reservations and held history. Imported records remain immutable. Live provider integration remains separate.
- 4E.5 requires repeat import, app writes, per-company reports and export across all four stores, followed by logical restore and comparison against expected changes. Existing reconciliation scripts alone cannot establish normal UI coverage.

## Cutover and rollback

Keep the synthetic routes isolated until the preceding evidence and production authorization gates pass. For a future cutover, stop writes and sending, take coordinated SQLite online backups and a PostgreSQL logical backup, verify restoration in isolation, import with explicit company mapping and compare per-company reports and links. Record the cutover point before enabling writes. Keep pending dispatches held.

If validation fails before writes resume, retain the original stores and restore the rehearsal target from its verified backup. After writes resume, stop writes and sending, preserve both databases and reconcile intervening writes before choosing a recovery point. Do not restart against stale SQLite data or replay external sends blindly. Hosted recovery and provider verification remain separate gates.

### Route inventory and cutover evidence

The [generated route inventory](pilot-route-inventory.md) maps controller routes and worker boundaries to storage and evidence. The [cutover rehearsal](../runbooks/local-postgres.md#reconcile-and-restore-the-pilot-stores) verifies scoped writes and restored summaries on disposable data. Default routes remain on SQLite until the release gates pass.

## Finance and equipment rehearsal

Owner-scoped PostgreSQL Finance and Inventory routes use migrations 035–039. The disposable rehearsal covers contract payments, supplier bills, cash movements, equipment work and sales. See verify-finance-contracts.cjs, verify-finance-expenses.cjs, verify-finance-cash.cjs, verify-inventory.cjs and verify-equipment-lifecycle.cjs under server/scripts. The browser rehearsal uses simulated identity and local PostgreSQL. Normal SQLite storage remains unchanged.

### Stock movements

Migration 040 adds owner-scoped quantity units and append-only movements. The disposable rehearsal verifies concurrent issue rejection, retry identity, returns, reversals, isolation and logical restore. The simulated browser covers setup, opening, use and low stock after reload. See server/scripts/verify-stock.cjs and verify-browser-finance.cjs.

## Company isolation

[PROD-3E](company-isolation.md) exercises the production API module and runtime PostgreSQL role with two synthetic companies. Hosted and staging verification remains separate.

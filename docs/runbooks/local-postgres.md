# Local PostgreSQL for EcoGrand

Use PostgreSQL 17 for storage rehearsals, matching the major version in CI. On Windows, the native binaries run directly from PowerShell. The helper keeps the cluster and its generated password in your Windows user folder. It listens on `127.0.0.1:55432` and starts on demand.

## One-time setup on Windows

1. Download the Windows x64 PostgreSQL 17 binaries from [EDB](https://www.enterprisedb.com/download-postgresql-binaries). Compare the archive's `Get-FileHash` SHA-256 output with the checksum published alongside it.
2. Extract the archive into `%LOCALAPPDATA%\EcoGrand\PostgreSQL17`. The archive's `pgsql\bin\pg_ctl.exe` should be under that folder. The cluster is initialized on first start with password authentication.

## Daily commands

Run from the repository root in PowerShell.

```powershell
.\scripts\local-postgres.ps1 Start
.\scripts\local-postgres.ps1 Status
.\scripts\local-postgres.ps1 Shell
.\scripts\local-postgres.ps1 Test
.\scripts\local-postgres.ps1 Stop
```

`Shell` opens `psql` for the local cluster. Use `\l` to list databases and `\q` to exit. Keep any scratch SQL and fixtures synthetic. The server log is in `dev-cluster\postgres.log` under the install directory.

`Test` starts PostgreSQL if needed and creates a fresh `ecogrand_test_storage_*` database. It runs the repository's storage suite and drops that database on exit. The suite creates additional temporary databases and roles for the import and HTTP rehearsals. The bootstrap role is a superuser of this dedicated cluster so it can set up the fixtures. The application tests establish separate runtime logins for permission checks.

The regular app still uses its existing storage configuration. This workflow verifies synthetic fixtures only. For a manually seeded browser or Entra rehearsal, use a separate synthetic database and restricted runtime login as described in the [migration plan](../architecture/postgresql-migration-plan.md).

## Rehearse a logical restore

Run `.\scripts\local-postgres.ps1 Test -RehearseRestore` from the repository root. The storage test suite adds a recovery check using the bundled `pg_dump` and `pg_restore`. It backs up the generated Communications test database, which contains fixtures from all four stores, and restores it into a second disposable database in the same cluster.

The check compares counts and row contents for representative data and import ledgers. It also uses the restricted runtime login to check company isolation, membership revocation, and held payload permissions on the restored database. The temporary archive and restore database are removed after verification, including on a verification failure. The rehearsal relies on the existing cluster roles. Hosted recovery and point-in-time restore are verified separately during staging.

On a machine that already uses containers, the CI `postgres:17` image is also suitable. Give the storage suite a disposable database URL through `ECOGRAND_PG_DISPOSABLE_TEST_URL` and run `npm run test:storage-scripts --prefix server`. The suite needs permission to create roles and databases, so use a dedicated test instance.

## Client Book restart rehearsal

Run `.\scripts\local-postgres.ps1 Test -BrowserBooking -RehearseRestore` from the repository root with both sets of npm dependencies and Playwright Chromium installed. The browser option builds Angular into `dist/postgres-rehearsal`. Use this build only with the disposable runner. The default app retains its existing storage.

The runner serves the ordinary Client Book and Add Entry screens on loopback with company-scoped Nest entries and crew controllers and a restricted PostgreSQL login. A synthetic signed identity is attached only to the selected company's requests. The address controller uses a fixed synthetic company and a dedicated PostgreSQL account. Its provider is a test double. There is no SQLite store, live Entra session or provider delivery in this test.

Check for the named Client Book test in the results. Chromium creates a warm lead, accepts with date TBD, rejects an invalid interval, schedules and moves the booking. It closes the browser context and Nest app, starts a fresh Nest app and pool, then checks the saved local times at a mobile viewport and one PostgreSQL job at revision two. This restarts the application, leaving PostgreSQL running. The separate restore check covers imported fixtures. Hosted recovery remains open.

### Crew restart rehearsal

The same command continues through Start Next Job with the accepted warm lead. Chromium assigns two synthetic employees at start, clocks one out early with a note and finishes with the other. The API rejects an overlapping assignment and another company's history request. Retrying completion before and after another Nest restart returns 409 and leaves the execution, two history rows and two linked hours rows unchanged. Check both employee timelines, clock timestamps and the sum of hours against the job. The short run checks consistency, not payroll rounding for a full shift.

### Calendar and address checks

Run the Client Book command above and `npm.cmd --prefix server run test -- --runInBand company-calendar.service.spec addresses.service.spec`. A fake autocomplete timeout consumes one attempt. The next query reaches the one-request cap without another provider call. The operator enters the address manually. The bookings screen reads the moved job in UTC after restart.

The same storage suite tests local creation, revision-checked updates, cancellation, retries and sales reopening. Linked cancellation uses a fake Calendar service. An unrelated job, unconfirmed request or stale event cannot delete the event. A failed conditional delete retains the booking for retry. The service tests simulate a timeout and check the event ID, exact ETag and disabled provider retries. No Google event is created, updated or deleted externally. Hosted sign-in, live provider behavior and the default SQLite screens remain separate.

### Communications read checks

The same browser command opens the imported synthetic conversation, checks the linked client and refreshes the thread. It revokes the disposable owner's membership, verifies that held campaigns are hidden, then restores access and retries. Only the held campaign ID appears. The test checks that the browser made no writes and that the imported sync cursor and webhook event key stayed unchanged.

Run `npm.cmd --prefix server run test -- --runInBand communications-chats.service.spec communications-chats.repository.spec postgres-chat-reads.spec` for related unit coverage. The ordinary sync and webhook paths still use the SQLite repository. The PostgreSQL runtime has read access to imported records under migration 024. Advancing a checkpoint and recording a signed replay require a scoped write path and independent isolation and rollback checks. Do not enable deliveries for this rehearsal.

### Scoped communications writes

Migration 033 adds a company-scoped runtime overlay for chat records. Imported records remain immutable. The security-invoker view combines the two stores for chat reads. Runtime access is restricted to active owners through row-level security.

Run the browser and restore command above. The storage suite exercises bounded synthetic sync pages, monotonic checkpoints, concurrent monthly reservations, invalid signatures, duplicate signed events, transaction rollback, company isolation and held campaign history. The signed endpoint uses an explicitly configured synthetic company and key. The ordinary application still uses SQLite for sync and webhooks. No provider connection or sending is enabled.

The rehearsal accepts a limited normalized event shape. A production webhook receiver needs provider-specific verification and routing, operational key management and a real provider adapter. Reconcile the runtime overlay separately when comparing imported snapshots. The restore test covers the imported baseline and the scoped write tests run after restore.

### Reconcile and restore the pilot stores

Run`.\scripts\local-postgres.ps1 Test -BrowserBooking -RehearseRestore`from the repository root. The test uses disposable PostgreSQL databases and synthetic identities. It clones the imported fixture, repeats all four imports, writes through scoped application paths, checks expected count changes and the unaffected company, and compares the exported reconciliation summary after a logical restore. Runtime chat overlay records are compared separately. Reimport rejects changed imported rows. The browser rehearsal covers the affected workflows and application restarts.

The [route inventory](../architecture/pilot-route-inventory.md) is checked by the storage test suite. Generate it with `node server/scripts/pilot-storage-inventory.cjs` after changing routes.

### Cutover and rollback boundaries

The default application remains on SQLite. Production cutover requires the release owner’s approval and the identity, isolation, provider and recovery gates. Before cutover, stop writers and background dispatch, capture and verify all four SQLite backups together, record the cutoff and company baselines, and rehearse import and reconciliation on an isolated PostgreSQL target. Compare the company summaries and exports, review exceptions, and keep delivery disabled until explicitly authorized.

If validation fails before writes resume, keep the original stores authoritative and discard the isolated target after preserving evidence. If writes have resumed, stop writers and dispatch again, preserve both stores and the post-cutoff changes, reconcile those changes with the owner, and verify the chosen recovery target before reopening access. Do not blindly reimport over changed rows or replay external deliveries. Hosted backup, point-in-time recovery and provider reconciliation require separate release evidence.

# PostgreSQL migration plan

DATA-4B · 2026-12-07 · Company access schema implemented in PROD-3B. PROD-4A adds the address usage import rehearsal.

EcoCut and EcoAir share one PostgreSQL database per environment. Each business record belongs to a company, and each person uses one login with explicit memberships. This plan maps the [four SQLite stores](sqlite-inventory.md) to that design. [Company access boundaries](company-access-boundaries.md) cover who may use each operation.

## Company access schema

Apply [001_company_access.sql](../../server/postgres/migrations/001_company_access.sql) once per database as the migration owner with permission to create group roles. Use PostgreSQL 17 for the reference environment. Give the API a separate login that inherits `ecogrand_runtime` and has no table ownership, role administration, row security bypass, or membership in the migration or access administration roles. Reserve `ecogrand_access_admin` for the separate membership administration path. Company owner and employee roles are company-specific records. They do not confer access administration.

Each user can have one or more explicit identity links. Verified issuer and subject identify a login. A user can have different roles in different companies. Revoking a membership removes access to that company. Disabling a user removes access to all companies.

For a protected operation, start a transaction, then set `crm.identity_issuer` and `crm.identity_subject` from the verified access token, and `crm.company_id` from the requested company. Bind each value as a query parameter and pass `true` as the third argument to PostgreSQL's `set_config` so it lasts only for that transaction. Execute the queries on the same connection. Use `crm_access.active_company_role(company_id)` to check membership and enforce operation permissions. Row policies enforce the selected company on reads and writes for tables that adopt the helper. The context variables depend on a trusted API connection. Never expose arbitrary SQL or allow requests to supply identity claims directly. Workspace listing across companies needs a separate, narrowly scoped read path in PROD-3D.

To run the [company access checks](../../server/postgres/tests/company_access.sql), apply the migration in a **disposable** database, then run the fixture with `psql -X -v ON_ERROR_STOP=1 -f server/postgres/tests/company_access.sql` as a test administrator that can assume both group roles. The fixture creates synthetic companies, users and job rows and checks company reads and writes, membership changes, disabled users, issuer matching, and clearing context after commit and rollback. It leaves its test data in that database. PostgreSQL is not yet wired into the running application.

## Ownership and keys

- Keep global company and identity tables. Uniquely identify sign-ins by `(issuer, subject)` and memberships by `(company_id, user_id)`. Employees and CRM users are separate records. Confirm the Entra claims during PROD-3A before creating production memberships.
- Require a company ID on business tables, including join tables, audit records, import mappings and provider work. Give records stable IDs and make `(company_id, id)` unique wherever another record references them. Use both columns in each business foreign key. Enforce uniqueness at its real scope, such as a provider event within a company and provider account. Keep email and phone searchable within a company so contacts can share them. [PostgreSQL constraints](https://www.postgresql.org/docs/current/ddl-constraints.html)
- Apply row-level security to company tables for reads and writes. Server code resolves membership and sets the authorized context inside the query transaction. Empty context denies access. Keep table ownership and migration grants separate from the runtime role. Test the runtime role on a reused pooled connection after commit and rollback. [Row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) · [Transaction-local settings](https://www.postgresql.org/docs/current/functions-admin.html)
- Give provider accounts explicit company bindings and store credential references outside business payloads. Where a vendor account really shares billing, track its joint cap separately from the company counters shown in the CRM. Ambiguous callback ownership blocks ingestion until there is an approved routing rule.

## Mapping the four stores

| SQLite source  | Proposed PostgreSQL records and preservation rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entries        | Clients, opportunities and jobs, with job configuration, notes and calendar links. Create one opportunity per entry and at most one job per opportunity. An accepted entry gets a job. Existing execution or crew history also requires a stable job reference, even if the opportunity has since been reopened. Flag inconsistent lifecycle data for review. Map the original entry ID to the opportunity and resolve crew links to its job. Preserve sales outcome independently from scheduling and execution. An accepted job can have no date. A past schedule alone does not mark a job finished. Preserve contact and job labels saved in historical snapshots. |
| Employees      | Employees, assignments, crew history, and hours. Map employee IDs within company and preserve assignment grouping, linked hours, clock times and each history record’s continuity link. Manual work can have no linked job. If a link is present, require a valid same-company reference. Preserve legacy totals and historical rates when available, with exact decimals and explicit review for missing or unparseable values.                                                                                                                                                                                                                                       |
| Communications | Provider accounts, conversations, messages, contacts and phone lookups, CRM links, read markers, sync cursors, callbacks, campaign records, suppressions and usage. Scope external IDs to a verified account. Keep deduplication keys and cursor positions. Preserve legacy shared read markers as a baseline if personal read state is introduced. Archive imported pending dispatches in a held state excluded from sending. Preserve consent and suppression history.                                                                                                                                                                                               |
| Address usage  | Monthly company counters by provider/account and metric, plus shared account caps where applicable. Preserve source periods and counts to avoid resetting a live monthly limit. When exports overlap for the same account and month, reconcile to authoritative totals before activating lookups.                                                                                                                                                                                                                                                                                                                                                                      |

Start and finish actions update the job, assignment, crew history and hours as one database transaction. Where Calendar or another provider also changes, record the correlated provider operation durably. Retry with a stable operation key and reconcile uncertain responses before trying again.

## Import and cutover

### Address quota counters

Apply [002_address_usage.sql](../../server/postgres/migrations/002_address_usage.sql) after the company access migration on a separate staging database. The access administrator registers each dedicated Google account in `crm_usage.address_accounts` with its company UUID, opaque account key, and stable legacy source ID. The account key identifies the provider account without storing its secret. This first slice supports one legacy source per account and dedicated accounts only. Resolve shared accounts and overlapping exports before activating PostgreSQL quota enforcement.

Use a coordinated frozen backup made with the [SQLite backup runbook](../runbooks/sqlite-backup-restore.md). Run preflight from the repository root:

```powershell
npm.cmd run import:address-usage --prefix server -- --backup "<archive directory>" --company "<company UUID>" --account "<opaque key>" --source "<source id>"
```

Preflight checks the archive's four database checksums and integrity, then checks the address store schema and counter rows. It does not connect to PostgreSQL. For a synthetic rehearsal, load `ECOGRAND_ADDRESS_IMPORT_DATABASE_URL` from ignored local configuration and repeat with `--apply`. Its login must be able to assume `ecogrand_usage_import`, have no superuser or row security bypass privileges, and be separate from the app and access administrator credentials. The importer requires the preapproved binding. It compares the saved and restored counts and timestamps before committing. Replaying the same archive checks target values and returns unchanged. A different snapshot, existing untracked counters, or changed target rows require review. Failed batches roll back the counts and ledger together.

SQLite is the default for address reservations. The synthetic app can opt into PostgreSQL after applying [006_address_reservations.sql](../../server/postgres/migrations/006_address_reservations.sql). Set `NODE_ENV` to `development` or `test`, and configure `ECOGRAND_SYNTHETIC_ADDRESS_DATABASE_URL`, `ECOGRAND_SYNTHETIC_ADDRESS_COMPANY_ID`, and `ECOGRAND_SYNTHETIC_ADDRESS_ACCOUNT_KEY`. Use a local disposable `ecogrand_test_*` database, a restricted runtime login, a dedicated Google account mapping, and an active membership for issuer `urn:ecogrand:synthetic` and subject `address-usage`. The app rejects real Google credentials in this mode.

The PostgreSQL reservation increments the company account's counter in one conditional write before calling the provider. Replicas must use identical caps. Shared accounts across companies and authenticated request scope still need implementation before live use. Run `npm.cmd run test:storage-scripts --prefix server` with `ECOGRAND_PG_DISPOSABLE_TEST_URL` to exercise concurrent reservations with a mocked provider.

### Clients, opportunities and jobs

Apply [003_entries.sql](../../server/postgres/migrations/003_entries.sql) in staging. Start with a verified, coordinated backup from one company and run preflight from the repository root:

```powershell
npm.cmd run import:entries --prefix server -- --backup "<archive directory>" --company "<company UUID>" --source "<source id>"
```

Preflight verifies all four database files, checks the Entries and Employees schemas, and reports counts and a checksum for those two stores. An entry row number in an error refers to the archive's entries sorted by legacy ID. Conflicting contact details, possible split clients and unresolved crew job references stop the batch. Review these in a restricted workspace and correct the source or prepare an explicitly reconciled export before taking a new backup.

After reviewing ownership, the access administrator inserts the approved company UUID, stable source ID and preflight checksum into `crm_entries.sources`. For the staging rehearsal, configure `ECOGRAND_ENTRIES_IMPORT_DATABASE_URL` with a separate login that can assume `ecogrand_entries_import` and has no row security bypass. Repeat the command with `--apply`. It requires the approved source and checksum, reconciles all three tables in one transaction, and checks the saved rows on each identical retry. Changed snapshots or data require review. Use a fresh staging target for a new rehearsal.

Client IDs are deterministic within the company, with the original client key preserved for Communications. Opportunities retain their legacy entry ID and original entry record, including quote configuration, labels and notes. Crew migration resolves `jobEntryId` to `crm_entries.jobs.opportunity_id` within the same company. Accepted entries get jobs even without a date. Reopened entries retain jobs if execution or crew links exist. Past schedules do not imply completion. The app connects to PostgreSQL in the storage integration step.

### Roster, assignments and hours

Apply [004_crew.sql](../../server/postgres/migrations/004_crew.sql) after the Entries migration in staging. Run the same Entries command with an additional `--crew` flag. Preflight checks the roster, assignments, history and hours without connecting to PostgreSQL. Add `--apply` after importing Entries from the same approved backup. The crew import checks that the company, source and checksum match the Entries import.

Assignment IDs are preserved, including for work with no linked CRM job. Employee, job, assignment, continuity and hours references stay within the company. Rates and hours use exact PostgreSQL numeric columns. The legacy records preserve original timestamps, labels, notes and statuses for reconciliation. The import verifies every row and commits the roster, assignments, history, hours and ledger together. A retry verifies the same records again.

The synthetic job run rehearsal applies [007_job_run_transactions.sql](../../server/postgres/migrations/007_job_run_transactions.sql) and runs the existing Start and Finish rules against imported PostgreSQL records. The transaction serializes run changes per company and saves job execution, crew history, roster activity, and linked hours together. The rehearsal covers concurrent starts and rollback after an hours write fails. The workflow still needs to be connected to the authenticated API and its company scope.

The API now has a synthetic-only authenticated seam at `POST /employees/postgres/companies/:companyId/history/:entryId/start` and `/end`. It verifies the Entra bearer token, then PostgreSQL checks the verified issuer and subject against the requested company membership in the same transaction. The database currently permits owners only for this operation, matching the owner-only pilot. The endpoint is disabled unless `ECOGRAND_SYNTHETIC_JOB_RUNS_DATABASE_URL` points to a local `ecogrand_test_*` database in development or test mode; use the restricted runtime login and synthetic records. Never configure this variable with a hosted or customer-data database. The normal SQLite-backed employee routes remain unchanged. This endpoint does not complete PROD-3C: other business routes still need API authorization and cross-company tests before production data is enabled.

### Communications and held broadcasts

Apply [005_communications.sql](../../server/postgres/migrations/005_communications.sql) in staging. Run preflight against the same coordinated backup used for Entries:

```powershell
npm.cmd run import:communications --prefix server -- --backup "<archive directory>" --company "<company UUID>" --source "<source id>"
```

Preflight verifies the archive, checks the chat and Broadcast schemas, checks links within the source, and reports record counts, required providers and the Communications checksum. The access administrator records the approved checksum and opaque account keys in `crm_communications.sources`. Configure a dedicated account for each required provider. Shared or mixed provider archives require a separate reconciliation plan.

Repeat with `--apply` using the restricted Entries import connection. The import requires the same approved Entries snapshot and resolves CRM links by company and legacy client key. It preserves suppressions, chat cursors, read markers, usage and webhook event keys. Pending dispatch payloads go in a separate held archive. The import uses SQLite and PostgreSQL connections only. Runtime integration must keep held dispatches out of sending and require fresh operator review before any future release.

### General sequence

The storage test suite rehearses all four imports from one synthetic backup when `ECOGRAND_PG_DISPOSABLE_TEST_URL` points to a disposable PostgreSQL database. The rehearsal checks matching CRM and Communications client links, job hours, address counts, safe retries, and rollback on a broken link. It also checks that scheduled broadcasts stay in the held archive.

1. **Freeze inputs.** Take a coordinated backup of all four SQLite stores and verify the manifest, hashes, schema versions and integrity. Record a stable source ID per originating installation, snapshot ID/hash, and an approved mapping from each source to one company. For a mixed source, require an explicit record-level mapping and verify every linked group. Never infer company from contact information, filenames or a default workspace.
2. **Preflight in staging.** Read snapshots without writing to them. Reject unknown ownership, cross-company links, dangling references and unreadable values. Compare the legacy client grouping within each company, but surface collisions and conflicting contact details for explicit decisions before assigning stable IDs. Check provider links and overlapping counters against the confirmed account mapping from PROD-2A. Keep reports limited to counts, reason codes and opaque references.
3. **Load and publish.** Load parents before dependents, resolve legacy IDs, then validate all links and reconciliation totals in staging before publishing a company’s batch. Record a unique mapping keyed by `(company_id, source_id, entity_type, legacy_key)`, with the target ID and a source fingerprint. Use an import lock and transaction for publication. An identical rerun produces no changes. Conflicting source values or target edits stop publication for review. Unknown or rejected records prevent that company’s cutover until resolved.
4. **Reconcile and switch.** After a synthetic rehearsal and the privacy and access gates, pause writes and provider work, take the final snapshot, and compare each company’s counts by status, hours, exact money totals where convertible, contacts, links, schedules, suppressions and usage. Compare fixtures through the API using the restricted runtime role. Enable work only after sign-off. Before new PostgreSQL writes, SQLite remains the fallback. After writes, preserve and reconcile them before restoring or switching back. Test recovery against the [production architecture targets](production-target.md#deployment-and-operations).

## Evidence required for implementation

- Identical legacy IDs, phone numbers and email addresses can appear in both companies without combining records. A forced cross-company reference fails in PostgreSQL. Missing ownership or a broken required link leaves the company unpublished.
- Two identical runs, including a retry after interruption, create the same IDs, links and totals. A changed source value or post-import target edit is flagged for review.
- A declined opportunity stays declined, an accepted job without a date still needs scheduling, and finished jobs and manual crew hours match the source. A pending Broadcast import triggers zero deliveries.
- A restored database preserves company access rules. A reopened pool connection after an error cannot see the prior company’s data.

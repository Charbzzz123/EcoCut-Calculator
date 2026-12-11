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

On a machine that already uses containers, the CI `postgres:17` image is also suitable. Give the storage suite a disposable database URL through `ECOGRAND_PG_DISPOSABLE_TEST_URL` and run `npm run test:storage-scripts --prefix server`. The suite needs permission to create roles and databases, so use a dedicated test instance.

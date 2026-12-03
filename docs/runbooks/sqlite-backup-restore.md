# SQLite backup and restore

This procedure backs up the four application databases: entries, employees, communications, and address usage. It uses SQLite's online backup API, checks each copy, and records a SHA-256 checksum in a manifest.

## Create a backup

1. Stop the API if the four databases must represent one coordinated point in time. The databases are independent and cannot share a transaction.
2. Choose a backup directory outside every active database directory. Prefer a separate drive or secured remote mount; the script does not upload or encrypt backups.
3. From the repository root, run:

   ```powershell
   npm run backup:data --prefix server -- --destination "E:\EcoCutBackups"
   ```

4. Keep the complete timestamped `ecocut-backup-<UTC timestamp>` folder, including `manifest.json`. Do not copy only individual database files from an active WAL-mode database.

The command refuses a missing database or a destination inside the active database directory. It writes into a temporary folder first, verifies all copies, then renames the finished folder into place. A failed run removes its incomplete folder.

## Restore to a new directory

Restore never overwrites files and does not change the live database paths. Choose a new, empty destination directory and run:

```powershell
npm run restore:data --prefix server -- --backup "E:\EcoCutBackups\ecocut-backup-20261202T120000Z" --destination "C:\EcoCutRestore\data"
```

The command checks the manifest, checksums, and SQLite integrity, stages the restored databases, then publishes the complete directory. Point a test instance's four database path variables at the restored files and start it. Verify client history, employee roster/history, chats and links, address usage, and calendar references before considering a production path change.

## Limits and safe operation

- Stop the API before creating a coordinated backup. Online backup makes each individual database safe to copy; four separate databases cannot be captured at one cross-database instant while writes continue.
- The command creates a local copy only. Schedule it, encrypt it, set retention, and send it to a separate failure domain only after the host, budget, credentials, and recovery targets are chosen.
- Restore into a new directory first. Keep the prior data untouched until the restored app is checked and a deliberate path switch is approved.
- Schema migrations apply automatically when a repository opens its database. They run one version at a time in a transaction; a failed version leaves the database at its prior version and prevents that repository from starting.
- For old database files in `server/server/data/`, first follow the existing [database path migration](quo-chats.md#local-database-path-migration) section, then back up the canonical files.

## Related files

- `server/scripts/backup-sqlite-data.cjs`
- `server/scripts/restore-sqlite-data.cjs`
- `server/src/storage/sqlite-migrations.ts`
- [Production storage decision](../decisions/0002-cloud-run-neon.md)

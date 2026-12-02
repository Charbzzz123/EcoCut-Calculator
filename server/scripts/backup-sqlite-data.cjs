require('./sqlite-archive.cjs')
  .runBackupCli(process.argv.slice(2))
  .catch((error) => {
    process.stderr.write(
      `SQLite backup failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });

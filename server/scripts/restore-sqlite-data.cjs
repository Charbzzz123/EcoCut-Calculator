require('./sqlite-archive.cjs')
  .runRestoreCli(process.argv.slice(2))
  .catch((error) => {
    process.stderr.write(
      `SQLite restore failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });

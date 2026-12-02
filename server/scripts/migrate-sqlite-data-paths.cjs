const { randomUUID } = require('node:crypto');
const {
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  copyFileSync,
  openSync,
  readSync,
  closeSync,
} = require('node:fs');
const { basename, dirname, join, resolve } = require('node:path');
const Database = require('better-sqlite3');

const DATABASE_FILES = [
  'entries.db',
  'employees.db',
  'address-usage.db',
  'communications.db',
];
const SQLITE_FILE_HEADER = Buffer.from('SQLite format 3\0', 'ascii');

const assertSqliteFileHeader = (filePath) => {
  const descriptor = openSync(filePath, 'r');
  const header = Buffer.alloc(SQLITE_FILE_HEADER.length);
  let bytesRead;
  try {
    bytesRead = readSync(descriptor, header, 0, header.length, 0);
  } finally {
    closeSync(descriptor);
  }

  if (bytesRead !== SQLITE_FILE_HEADER.length || !header.equals(SQLITE_FILE_HEADER)) {
    throw new Error(`Source is not a SQLite database: ${filePath}`);
  }
};

const migrateSqliteFile = async (sourcePath, targetPath) => {
  if (!existsSync(sourcePath)) {
    return 'missing';
  }
  if (existsSync(targetPath)) {
    return 'target-exists';
  }

  mkdirSync(dirname(targetPath), { recursive: true });
  const temporaryPath = join(
    dirname(targetPath),
    `.${basename(targetPath)}.${randomUUID()}.tmp`,
  );

  let source;
  try {
    assertSqliteFileHeader(sourcePath);
    source = new Database(sourcePath, { readonly: true, fileMustExist: true });
    const sourceIntegrity = source.pragma('integrity_check', { simple: true });
    if (sourceIntegrity !== 'ok') {
      throw new Error(
        `SQLite integrity check failed for ${sourcePath}: ${sourceIntegrity}`,
      );
    }

    await source.backup(temporaryPath);
    source.close();
    source = undefined;

    const verification = new Database(temporaryPath, { fileMustExist: true });
    let integrity;
    try {
      const journalMode = verification.pragma('journal_mode = DELETE', {
        simple: true,
      });
      if (journalMode !== 'delete') {
        throw new Error(
          `Could not checkpoint SQLite backup before migration: ${temporaryPath}`,
        );
      }
      integrity = verification.pragma('integrity_check', { simple: true });
    } finally {
      verification.close();
    }
    if (integrity !== 'ok') {
      throw new Error(
        `SQLite integrity check failed for ${sourcePath}: ${integrity}`,
      );
    }

    // DELETE journal mode checkpoints the backup; these sidecars are now disposable.
    rmSync(`${temporaryPath}-wal`, { force: true });
    rmSync(`${temporaryPath}-shm`, { force: true });

    // Rename within the target directory so the destination is never partial.
    renameSync(temporaryPath, targetPath);
    return 'migrated';
  } catch (error) {
    if (source?.open) {
      source.close();
    }
    rmSync(temporaryPath, { force: true });
    rmSync(`${temporaryPath}-wal`, { force: true });
    rmSync(`${temporaryPath}-shm`, { force: true });
    throw error;
  }
};

const copyLegacyFile = (sourcePath, targetPath) => {
  if (!existsSync(sourcePath)) {
    return 'missing';
  }
  if (existsSync(targetPath)) {
    return 'target-exists';
  }

  mkdirSync(dirname(targetPath), { recursive: true });
  const temporaryPath = `${targetPath}.${randomUUID()}.tmp`;
  try {
    copyFileSync(sourcePath, temporaryPath);
    renameSync(temporaryPath, targetPath);
    return 'migrated';
  } catch (error) {
    rmSync(temporaryPath, { force: true });
    throw error;
  }
};

const migrateLegacyDataDirectory = async (serverRoot) => {
  const sourceDirectory = join(serverRoot, 'server', 'data');
  const targetDirectory = join(serverRoot, 'data');
  let migrated = 0;
  let preserved = 0;

  for (const fileName of DATABASE_FILES) {
    const result = await migrateSqliteFile(
      join(sourceDirectory, fileName),
      join(targetDirectory, fileName),
    );
    if (result === 'migrated') {
      migrated += 1;
      console.log(`Migrated ${fileName}; original remains as a safety copy.`);
    } else if (result === 'target-exists') {
      preserved += 1;
      console.log(
        `Kept existing target ${fileName}; legacy copy was not changed.`,
      );
    }
  }

  const snapshotResult = copyLegacyFile(
    join(sourceDirectory, 'entries-store.json'),
    join(targetDirectory, 'entries-store.json'),
  );
  if (snapshotResult === 'migrated') {
    migrated += 1;
    console.log(
      'Copied entries-store.json; original remains as a safety copy.',
    );
  } else if (snapshotResult === 'target-exists') {
    preserved += 1;
    console.log(
      'Kept existing target entries-store.json; legacy copy was not changed.',
    );
  }

  console.log(
    `Finished. Migrated ${migrated} file(s); left ${preserved} existing target(s) untouched.`,
  );
  console.log(`Legacy files remain in ${sourceDirectory}.`);
};

if (require.main === module) {
  const serverRoot = resolve(__dirname, '..');
  migrateLegacyDataDirectory(serverRoot).catch((error) => {
    console.error('SQLite path migration failed:', error);
    process.exitCode = 1;
  });
}

module.exports = { migrateLegacyDataDirectory, migrateSqliteFile };

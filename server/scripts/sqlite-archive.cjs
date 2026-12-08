const { createHash } = require('node:crypto');
const {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const BACKUP_FORMAT = 'ecocut-sqlite-backup';
const BACKUP_FORMAT_VERSION = 1;
const STORES = [
  {
    name: 'entries',
    file: 'entries.db',
    environmentVariable: 'ENTRIES_DB_PATH',
  },
  {
    name: 'employees',
    file: 'employees.db',
    environmentVariable: 'EMPLOYEES_DB_PATH',
  },
  {
    name: 'communications',
    file: 'communications.db',
    environmentVariable: 'COMMUNICATIONS_DB_PATH',
  },
  {
    name: 'address-usage',
    file: 'address-usage.db',
    environmentVariable: 'ADDRESS_USAGE_DB_PATH',
  },
];

const isWithin = (parentPath, childPath) => {
  const relative = path.relative(parentPath, childPath);
  return (
    relative === '' ||
    (!relative.startsWith('..') && !path.isAbsolute(relative))
  );
};

const resolveActiveDatabasePaths = (
  workingDirectory = process.cwd(),
  environment = process.env,
) =>
  STORES.map((store) => {
    const configuredPath = environment[store.environmentVariable]?.trim();
    if (configuredPath) {
      return {
        ...store,
        path: path.resolve(workingDirectory, configuredPath),
      };
    }

    const canonicalPath = path.resolve(__dirname, '..', 'data', store.file);
    const legacyPath = path.resolve(
      workingDirectory,
      'server',
      'data',
      store.file,
    );
    return {
      ...store,
      path:
        !existsSync(canonicalPath) && existsSync(legacyPath)
          ? legacyPath
          : canonicalPath,
    };
  });

const sha256File = (filePath) =>
  createHash('sha256').update(readFileSync(filePath)).digest('hex');

const verifyDatabase = (filePath) => {
  const database = new Database(filePath, {
    fileMustExist: true,
    readonly: true,
  });
  try {
    const integrity = database.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') {
      throw new Error(
        `SQLite integrity check failed for ${filePath}: ${integrity}`,
      );
    }
  } finally {
    database.close();
  }
};

const backupOneDatabase = async (sourcePath, destinationPath) => {
  const source = new Database(sourcePath, {
    fileMustExist: true,
    readonly: true,
  });
  try {
    await source.backup(destinationPath);
  } finally {
    source.close();
  }
  verifyDatabase(destinationPath);
};

const createBackup = async ({
  destinationRoot,
  sourcePaths = resolveActiveDatabasePaths(),
  createdAt = new Date(),
}) => {
  if (!destinationRoot) {
    throw new Error('A backup destination directory is required.');
  }
  const resolvedDestinationRoot = path.resolve(destinationRoot);
  for (const source of sourcePaths) {
    if (isWithin(path.dirname(source.path), resolvedDestinationRoot)) {
      throw new Error(
        `Backup destination must be outside the active ${source.name} database directory.`,
      );
    }
    if (!existsSync(source.path)) {
      throw new Error(
        `Active ${source.name} database was not found: ${source.path}`,
      );
    }
  }

  mkdirSync(resolvedDestinationRoot, { recursive: true });
  const timestamp = createdAt
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  const finalDirectory = path.join(
    resolvedDestinationRoot,
    `ecocut-backup-${timestamp}`,
  );
  if (existsSync(finalDirectory)) {
    throw new Error(`Backup already exists: ${finalDirectory}`);
  }

  const stagingDirectory = mkdtempSync(
    path.join(resolvedDestinationRoot, '.ecocut-backup-'),
  );
  try {
    const databaseManifest = [];
    for (const store of sourcePaths) {
      const backupPath = path.join(stagingDirectory, store.file);
      await backupOneDatabase(store.path, backupPath);
      databaseManifest.push({
        name: store.name,
        file: store.file,
        sizeBytes: statSync(backupPath).size,
        sha256: sha256File(backupPath),
        integrity: 'ok',
      });
    }

    const manifest = {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      createdAt: createdAt.toISOString(),
      consistency: 'separate-sqlite-database-snapshots',
      databases: databaseManifest,
    };
    writeFileSync(
      path.join(stagingDirectory, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { flag: 'wx' },
    );
    renameSync(stagingDirectory, finalDirectory);
    return finalDirectory;
  } catch (error) {
    rmSync(stagingDirectory, { recursive: true, force: true });
    throw error;
  }
};

const readBackupManifest = (backupDirectory) => {
  const manifestPath = path.join(backupDirectory, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (
    manifest.format !== BACKUP_FORMAT ||
    manifest.formatVersion !== BACKUP_FORMAT_VERSION ||
    !Array.isArray(manifest.databases)
  ) {
    throw new Error('Unsupported or invalid EcoCut SQLite backup manifest.');
  }

  const backupByName = new Map(
    manifest.databases.map((database) => [database.name, database]),
  );
  for (const store of STORES) {
    const backup = backupByName.get(store.name);
    if (
      !backup ||
      backup.file !== store.file ||
      typeof backup.sha256 !== 'string' ||
      backup.integrity !== 'ok'
    ) {
      throw new Error(
        `Backup is missing a valid ${store.name} database record.`,
      );
    }
  }
  if (manifest.databases.length !== STORES.length) {
    throw new Error('Backup contains an unexpected database list.');
  }
  return manifest;
};

const verifyBackupStore = (backupDirectory, manifest, storeName) => {
  const store = STORES.find(({ name }) => name === storeName);
  const record = manifest.databases.find(({ name }) => name === storeName);
  if (!store || !record || record.file !== store.file) {
    throw new Error('Invalid backup store: ' + storeName);
  }
  const filePath = path.join(backupDirectory, store.file);
  if (!existsSync(filePath) || sha256File(filePath) !== record.sha256) {
    throw new Error('Backup checksum failed for ' + storeName + '.');
  }
  // Opening a WAL-mode backup can leave an empty WAL and a shared memory file.
  // An archive must not rely on unverified journal contents for its rows.
  if (
    ['-wal', '-journal'].some((suffix) => {
      const sidecar = filePath + suffix;
      return existsSync(sidecar) && statSync(sidecar).size > 0;
    })
  ) {
    throw new Error('Unexpected SQLite sidecar for ' + storeName + '.');
  }
  verifyDatabase(filePath);
  return { filePath, sha256: record.sha256 };
};

const restoreBackup = async ({ backupDirectory, destinationDirectory }) => {
  if (!backupDirectory || !destinationDirectory) {
    throw new Error('Backup and restore destination directories are required.');
  }
  const resolvedBackupDirectory = path.resolve(backupDirectory);
  const resolvedDestination = path.resolve(destinationDirectory);
  if (!existsSync(resolvedBackupDirectory)) {
    throw new Error(
      `Backup directory was not found: ${resolvedBackupDirectory}`,
    );
  }
  if (existsSync(resolvedDestination)) {
    throw new Error(
      `Restore destination already exists; choose a new directory: ${resolvedDestination}`,
    );
  }
  if (
    isWithin(resolvedBackupDirectory, resolvedDestination) ||
    isWithin(resolvedDestination, resolvedBackupDirectory)
  ) {
    throw new Error(
      'Restore destination must be separate from the backup directory.',
    );
  }

  const manifest = readBackupManifest(resolvedBackupDirectory);
  const parentDirectory = path.dirname(resolvedDestination);
  mkdirSync(parentDirectory, { recursive: true });
  const stagingDirectory = mkdtempSync(
    path.join(
      parentDirectory,
      `.${path.basename(resolvedDestination)}.restore-`,
    ),
  );
  try {
    for (const store of STORES) {
      const { filePath } = verifyBackupStore(
        resolvedBackupDirectory,
        manifest,
        store.name,
      );
      await backupOneDatabase(
        filePath,
        path.join(stagingDirectory, store.file),
      );
    }
    writeFileSync(
      path.join(stagingDirectory, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { flag: 'wx' },
    );
    renameSync(stagingDirectory, resolvedDestination);
    return resolvedDestination;
  } catch (error) {
    rmSync(stagingDirectory, { recursive: true, force: true });
    throw error;
  }
};

const readArgument = (args, name) => {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
};

const runBackupCli = async (args) => {
  const destinationRoot = readArgument(args, '--destination');
  if (!destinationRoot) {
    throw new Error(
      'Usage: npm run backup:data -- --destination <separate-backup-directory>',
    );
  }
  const backupPath = await createBackup({ destinationRoot });
  process.stdout.write(`Verified EcoCut backup created: ${backupPath}\n`);
};

const runRestoreCli = async (args) => {
  const backupDirectory = readArgument(args, '--backup');
  const destinationDirectory = readArgument(args, '--destination');
  if (!backupDirectory || !destinationDirectory) {
    throw new Error(
      'Usage: npm run restore:data -- --backup <backup-directory> --destination <new-data-directory>',
    );
  }
  const restorePath = await restoreBackup({
    backupDirectory,
    destinationDirectory,
  });
  process.stdout.write(`Verified restore created: ${restorePath}\n`);
};

const reportCliError = (error) => {
  process.stderr.write(
    `SQLite archive operation failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
};

module.exports = {
  createBackup,
  readBackupManifest,
  verifyBackupStore,
  resolveActiveDatabasePaths,
  restoreBackup,
  runBackupCli,
  runRestoreCli,
};

if (require.main === module) {
  const operation = path.basename(process.argv[1]);
  const run =
    operation === 'backup-sqlite-data.cjs' ? runBackupCli : runRestoreCli;
  run(process.argv.slice(2)).catch(reportCliError);
}

const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const Database = require('better-sqlite3');
const { createBackup, restoreBackup } = require('./sqlite-archive.cjs');

const createStores = (directory) =>
  ['entries', 'employees', 'communications', 'address-usage'].map((name) => {
    const file = `${name}.db`;
    const databasePath = path.join(directory, file);
    const database = new Database(databasePath);
    database.pragma('journal_mode = WAL');
    database.exec(
      'CREATE TABLE sample (id TEXT PRIMARY KEY, value TEXT NOT NULL)',
    );
    database
      .prepare('INSERT INTO sample (id, value) VALUES (?, ?)')
      .run(name, 'kept');
    database.close();
    return { name, file, path: databasePath };
  });

test('backs up WAL databases, verifies checksums, and restores without overwriting', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'ecocut-archive-'));
  try {
    const sourceDirectory = path.join(workspace, 'live');
    const backupRoot = path.join(workspace, 'backups');
    const restoreDirectory = path.join(workspace, 'restored');
    mkdirSync(sourceDirectory);
    const sourcePaths = createStores(sourceDirectory);

    const backupDirectory = await createBackup({
      destinationRoot: backupRoot,
      sourcePaths,
      createdAt: new Date('2026-12-02T12:00:00.000Z'),
    });
    const manifest = require(path.join(backupDirectory, 'manifest.json'));
    assert.equal(manifest.databases.length, 4);
    assert.ok(manifest.databases.every((record) => record.integrity === 'ok'));

    await restoreBackup({
      backupDirectory,
      destinationDirectory: restoreDirectory,
    });
    for (const store of sourcePaths) {
      const restored = new Database(path.join(restoreDirectory, store.file), {
        fileMustExist: true,
        readonly: true,
      });
      assert.equal(
        restored
          .prepare('SELECT value FROM sample WHERE id = ?')
          .pluck()
          .get(store.name),
        'kept',
      );
      assert.equal(restored.pragma('integrity_check', { simple: true }), 'ok');
      restored.close();
    }

    await assert.rejects(
      restoreBackup({
        backupDirectory,
        destinationDirectory: restoreDirectory,
      }),
      /already exists/,
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('rejects a backup destination under a live database directory', async () => {
  const workspace = mkdtempSync(
    path.join(os.tmpdir(), 'ecocut-archive-target-'),
  );
  try {
    const sourceDirectory = path.join(workspace, 'live');
    mkdirSync(sourceDirectory);
    const sourcePaths = createStores(sourceDirectory);
    await assert.rejects(
      createBackup({
        destinationRoot: path.join(sourceDirectory, 'backups'),
        sourcePaths,
      }),
      /outside the active entries database directory/,
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('rejects a corrupted backup before creating a restore destination', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'ecocut-archive-hash-'));
  try {
    const sourceDirectory = path.join(workspace, 'live');
    const backupRoot = path.join(workspace, 'backups');
    const restoreDirectory = path.join(workspace, 'restored');
    mkdirSync(sourceDirectory);
    const sourcePaths = createStores(sourceDirectory);
    const backupDirectory = await createBackup({
      destinationRoot: backupRoot,
      sourcePaths,
    });
    const fs = require('node:fs');
    fs.writeFileSync(path.join(backupDirectory, 'entries.db'), 'corrupted');

    await assert.rejects(
      restoreBackup({
        backupDirectory,
        destinationDirectory: restoreDirectory,
      }),
      /checksum failed for entries/,
    );
    assert.equal(fs.existsSync(restoreDirectory), false);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

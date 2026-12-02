import Database from 'better-sqlite3';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

interface SqlitePathMigrationScript {
  migrateSqliteFile(
    this: void,
    sourcePath: string,
    targetPath: string,
  ): Promise<'migrated' | 'target-exists'>;
}

const scriptRequire = createRequire(__filename);
const { migrateSqliteFile } = scriptRequire(
  '../../scripts/migrate-sqlite-data-paths.cjs',
) as SqlitePathMigrationScript;

describe('migrateSqliteFile', () => {
  let workspace: string;
  let sourcePath: string;
  let targetPath: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), 'ecocut-sqlite-migration-'));
    sourcePath = join(workspace, 'legacy', 'entries.db');
    targetPath = join(workspace, 'canonical', 'entries.db');
    mkdirSync(join(workspace, 'legacy'), { recursive: true });
    const source = new Database(sourcePath);
    source.exec(
      'CREATE TABLE entries (id TEXT PRIMARY KEY, value TEXT NOT NULL)',
    );
    source
      .prepare('INSERT INTO entries (id, value) VALUES (?, ?)')
      .run('1', 'kept');
    source.close();
  });

  afterEach(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  it('backs up a valid database, verifies it, and leaves the source untouched', async () => {
    const result = await migrateSqliteFile(sourcePath, targetPath);

    expect(result).toBe('migrated');
    expect(existsSync(sourcePath)).toBe(true);
    expect(existsSync(`${targetPath}-wal`)).toBe(false);
    expect(existsSync(`${targetPath}-shm`)).toBe(false);

    const migrated = new Database(targetPath, { readonly: true });
    expect(migrated.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(migrated.prepare('SELECT id, value FROM entries').all()).toEqual([
      { id: '1', value: 'kept' },
    ]);
    migrated.close();
  });

  it('backs up committed data still held in the source WAL', async () => {
    const source = new Database(sourcePath);
    source.pragma('journal_mode = WAL');
    source
      .prepare('INSERT INTO entries (id, value) VALUES (?, ?)')
      .run('2', 'wal');

    try {
      expect(await migrateSqliteFile(sourcePath, targetPath)).toBe('migrated');
    } finally {
      source.close();
    }

    const migrated = new Database(targetPath, { readonly: true });
    expect(migrated.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(
      migrated.prepare('SELECT id, value FROM entries ORDER BY id').all(),
    ).toEqual([
      { id: '1', value: 'kept' },
      { id: '2', value: 'wal' },
    ]);
    migrated.close();
  });

  it('never overwrites an existing destination', async () => {
    mkdirSync(join(workspace, 'canonical'), { recursive: true });
    const existing = new Database(targetPath);
    existing.exec('CREATE TABLE existing_data (value TEXT NOT NULL)');
    existing
      .prepare('INSERT INTO existing_data (value) VALUES (?)')
      .run('keep');
    existing.close();

    const result = await migrateSqliteFile(sourcePath, targetPath);

    expect(result).toBe('target-exists');
    const target = new Database(targetPath, { readonly: true });
    expect(target.prepare('SELECT value FROM existing_data').get()).toEqual({
      value: 'keep',
    });
    expect(
      target
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'entries'",
        )
        .get(),
    ).toBeUndefined();
    target.close();
  });

  it('does not leave a partial target when the source is invalid', async () => {
    const invalidSourcePath = join(workspace, 'legacy', 'invalid.db');
    const invalidTargetPath = join(workspace, 'canonical', 'invalid.db');
    writeFileSync(invalidSourcePath, 'not a SQLite database');

    await expect(
      migrateSqliteFile(invalidSourcePath, invalidTargetPath),
    ).rejects.toThrow();

    expect(existsSync(invalidSourcePath)).toBe(true);
    expect(existsSync(invalidTargetPath)).toBe(false);
    expect(existsSync(`${invalidTargetPath}-wal`)).toBe(false);
    expect(existsSync(`${invalidTargetPath}-shm`)).toBe(false);
  });
});

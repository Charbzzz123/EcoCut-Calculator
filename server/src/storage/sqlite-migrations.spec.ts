import Database from 'better-sqlite3';
import {
  applySqliteMigrations,
  listAppliedSqliteMigrations,
} from './sqlite-migrations';

describe('SQLite schema migrations', () => {
  let database: Database.Database;

  beforeEach(() => {
    database = new Database(':memory:');
  });

  afterEach(() => {
    database.close();
  });

  it('applies ordered migrations once and isolates namespaces', () => {
    const migration = {
      version: 1,
      up: (db: Database.Database) => {
        db.exec('CREATE TABLE values_table (value TEXT NOT NULL)');
        db.prepare('INSERT INTO values_table (value) VALUES (?)').run('kept');
      },
    };

    applySqliteMigrations(database, 'entries', [migration]);
    applySqliteMigrations(database, 'entries', [migration]);
    applySqliteMigrations(database, 'employees', [
      { version: 1, up: (db) => db.exec('CREATE TABLE employees (id TEXT)') },
    ]);

    expect(listAppliedSqliteMigrations(database, 'entries')).toEqual([1]);
    expect(listAppliedSqliteMigrations(database, 'employees')).toEqual([1]);
    expect(database.prepare('SELECT value FROM values_table').get()).toEqual({
      value: 'kept',
    });
  });

  it('keeps existing rows when the initial migration encounters a legacy table', () => {
    database.exec(
      'CREATE TABLE entries (id TEXT PRIMARY KEY, payload TEXT NOT NULL)',
    );
    database
      .prepare('INSERT INTO entries (id, payload) VALUES (?, ?)')
      .run('legacy-entry', '{"id":"legacy-entry"}');

    applySqliteMigrations(database, 'entries', [
      {
        version: 1,
        up: (db) =>
          db.exec(
            'CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, payload TEXT NOT NULL)',
          ),
      },
    ]);

    expect(database.prepare('SELECT id FROM entries').all()).toEqual([
      { id: 'legacy-entry' },
    ]);
  });

  it('rolls back schema and version when a migration fails', () => {
    expect(() =>
      applySqliteMigrations(database, 'entries', [
        {
          version: 1,
          up: (db) => {
            db.exec('CREATE TABLE partial_table (value TEXT)');
            throw new Error('migration failed');
          },
        },
      ]),
    ).toThrow('migration failed');

    expect(
      database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'partial_table'",
        )
        .get(),
    ).toBeUndefined();
    expect(listAppliedSqliteMigrations(database, 'entries')).toEqual([]);
  });

  it('rejects migration gaps and database versions newer than the app', () => {
    expect(() =>
      applySqliteMigrations(database, 'entries', [
        { version: 2, up: () => undefined },
      ]),
    ).toThrow('numbered sequentially');

    applySqliteMigrations(database, 'entries', [
      { version: 1, up: () => undefined },
    ]);
    database
      .prepare(
        'INSERT INTO ecocut_schema_migrations (namespace, version, applied_at) VALUES (?, ?, ?)',
      )
      .run('entries', 2, new Date().toISOString());

    expect(() =>
      applySqliteMigrations(database, 'entries', [
        { version: 1, up: () => undefined },
      ]),
    ).toThrow('unsupported entries schema version 2');
  });
});

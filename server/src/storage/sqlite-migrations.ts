import type Database from 'better-sqlite3';

export interface SqliteMigration {
  readonly version: number;
  readonly up: (database: Database.Database) => void;
}

interface MigrationVersionRow {
  readonly version: number | null;
}

interface AppliedMigrationRow {
  readonly version: number;
}

const MIGRATIONS_TABLE = 'ecocut_schema_migrations';

export const applySqliteMigrations = (
  database: Database.Database,
  namespace: string,
  migrations: readonly SqliteMigration[],
): void => {
  if (!namespace.trim()) {
    throw new Error('SQLite migration namespace is required.');
  }

  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) {
      throw new Error(
        `SQLite migrations for ${namespace} must be numbered sequentially from 1.`,
      );
    }
  });

  database.exec(`
    CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
      namespace TEXT NOT NULL,
      version INTEGER NOT NULL,
      applied_at TEXT NOT NULL,
      PRIMARY KEY (namespace, version)
    )
  `);

  const getCurrentVersion = (): number => {
    const row = database
      .prepare(
        'SELECT MAX(version) AS version FROM ecocut_schema_migrations WHERE namespace = ?',
      )
      .get(namespace) as MigrationVersionRow;
    return row.version ?? 0;
  };

  const currentVersion = getCurrentVersion();
  if (currentVersion > migrations.length) {
    throw new Error(
      `Database has unsupported ${namespace} schema version ${currentVersion}; this app supports up to ${migrations.length}.`,
    );
  }

  for (const migration of migrations) {
    if (migration.version <= currentVersion) {
      continue;
    }

    const applyMigration = database.transaction(() => {
      const latestVersion = getCurrentVersion();
      if (latestVersion >= migration.version) {
        return;
      }
      if (latestVersion !== migration.version - 1) {
        throw new Error(
          `Cannot apply ${namespace} schema version ${migration.version} after version ${latestVersion}.`,
        );
      }

      migration.up(database);
      database
        .prepare(
          'INSERT INTO ecocut_schema_migrations (namespace, version, applied_at) VALUES (?, ?, ?)',
        )
        .run(namespace, migration.version, new Date().toISOString());
    });
    applyMigration.immediate();
  }
};

export const ensureSqliteColumn = (
  database: Database.Database,
  tableName: string,
  columnName: string,
  columnDefinition: string,
): void => {
  const columns = database.pragma(`table_info(${tableName})`) as {
    name?: string;
  }[];
  if (!columns.some((column) => column.name === columnName)) {
    database.exec(
      `ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDefinition}`,
    );
  }
};

export const listAppliedSqliteMigrations = (
  database: Database.Database,
  namespace: string,
): number[] => {
  const rows = database
    .prepare(
      'SELECT version FROM ecocut_schema_migrations WHERE namespace = ? ORDER BY version',
    )
    .all(namespace) as AppliedMigrationRow[];
  return rows.map((row) => row.version);
};

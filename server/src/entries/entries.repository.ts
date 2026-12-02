import { Injectable, Logger } from '@nestjs/common';
import Database from 'better-sqlite3';
import { promises as fs, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { StoredEntry } from './entries.types';
import { resolveSqlitePath } from '../storage/sqlite-paths';
import { applySqliteMigrations } from '../storage/sqlite-migrations';

interface DbRow {
  payload: string;
}

@Injectable()
export class EntriesRepository {
  private readonly logger = new Logger(EntriesRepository.name);
  private readonly dbPath = resolveSqlitePath('entries.db', 'ENTRIES_DB_PATH');
  private readonly legacyJsonPath = resolveSqlitePath(
    'entries-store.json',
    'ENTRIES_STORE_PATH',
  );
  private readonly db: Database.Database;
  private readonly selectAllStmt: Database.Statement;
  private readonly deleteAllStmt: Database.Statement;
  private readonly insertStmt: Database.Statement;
  private readonly countStmt: Database.Statement;
  private legacyMigrated = false;

  constructor() {
    mkdirSync(dirname(this.dbPath), { recursive: true });
    this.db = new Database(this.dbPath);
    this.db.pragma('journal_mode = WAL');
    applySqliteMigrations(this.db, 'entries', [
      {
        version: 1,
        up: (database) =>
          database.exec(`CREATE TABLE IF NOT EXISTS entries (
            id TEXT PRIMARY KEY,
            payload TEXT NOT NULL
          )`),
      },
    ]);

    this.selectAllStmt = this.db.prepare(
      `SELECT payload FROM entries ORDER BY json_extract(payload, '$.createdAt') ASC`,
    );
    this.deleteAllStmt = this.db.prepare('DELETE FROM entries');
    this.insertStmt = this.db.prepare(
      'INSERT INTO entries (id, payload) VALUES (?, ?)',
    );
    this.countStmt = this.db.prepare('SELECT COUNT(*) as total FROM entries');
  }

  async loadEntries(): Promise<StoredEntry[]> {
    await this.migrateLegacySnapshot();
    const rows = this.selectAllStmt.all() as DbRow[];
    return rows.map((row) => JSON.parse(row.payload) as StoredEntry);
  }

  async saveEntries(entries: StoredEntry[]): Promise<void> {
    const tx = this.db.transaction((items: StoredEntry[]) => {
      this.deleteAllStmt.run();
      for (const entry of items) {
        this.insertStmt.run(entry.id, JSON.stringify(entry));
      }
    });
    await Promise.resolve(tx(entries));
  }

  private async migrateLegacySnapshot(): Promise<void> {
    if (this.legacyMigrated) {
      return;
    }
    const { total } = this.countStmt.get() as { total: number };
    if (total > 0) {
      this.legacyMigrated = true;
      return;
    }
    try {
      const raw = await fs.readFile(this.legacyJsonPath, 'utf8');
      const snapshot = JSON.parse(raw) as { entries?: StoredEntry[] };
      if (Array.isArray(snapshot.entries) && snapshot.entries.length > 0) {
        this.logger.log(
          `Migrating ${snapshot.entries.length} legacy entries from ${this.legacyJsonPath} into ${this.dbPath}`,
        );
        const tx = this.db.transaction((items: StoredEntry[]) => {
          for (const entry of items) {
            this.insertStmt.run(entry.id, JSON.stringify(entry));
          }
        });
        tx(snapshot.entries);
      }
    } catch (error) {
      if (!this.isFileMissing(error)) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Failed to import legacy entries store: ${message}`);
      }
    } finally {
      this.legacyMigrated = true;
    }
  }

  private isFileMissing(error: unknown): error is NodeJS.ErrnoException {
    if (!error || typeof error !== 'object') {
      return false;
    }
    return (
      'code' in (error as Record<string, unknown>) &&
      (error as NodeJS.ErrnoException).code === 'ENOENT'
    );
  }
}

import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { AddressUsageMetric } from './addresses.types';
import { resolveSqlitePath } from '../storage/sqlite-paths';
import { applySqliteMigrations } from '../storage/sqlite-migrations';
import { safeErrorCode } from '../logging/safe-error-code';

interface UsageRow {
  readonly metric: AddressUsageMetric;
  readonly count: number;
}

export interface AddressUsageStore {
  getMonthlyCounts(
    monthKey: string,
  ):
    | Record<AddressUsageMetric, number>
    | Promise<Record<AddressUsageMetric, number>>;
  tryReserveRequest(
    monthKey: string,
    metric: AddressUsageMetric,
    cap: number,
  ): boolean | Promise<boolean>;
}

@Injectable()
export class AddressesUsageRepository
  implements AddressUsageStore, OnModuleDestroy
{
  private readonly logger = new Logger(AddressesUsageRepository.name);
  private readonly dbPath = resolveSqlitePath(
    'address-usage.db',
    'ADDRESS_USAGE_DB_PATH',
  );
  private readonly db: Database.Database;
  private readonly selectMonthlyStmt: Database.Statement;
  private readonly reserveStmt: Database.Statement;

  constructor() {
    mkdirSync(dirname(this.dbPath), { recursive: true });
    this.db = new Database(this.dbPath);
    this.db.pragma('journal_mode = WAL');
    applySqliteMigrations(this.db, 'address-usage', [
      {
        version: 1,
        up: (database) =>
          database.exec(`CREATE TABLE IF NOT EXISTS address_usage (
            month_key TEXT NOT NULL,
            metric TEXT NOT NULL,
            count INTEGER NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (month_key, metric)
          )`),
      },
    ]);

    this.selectMonthlyStmt = this.db.prepare(
      'SELECT metric, count FROM address_usage WHERE month_key = ?',
    );
    this.reserveStmt = this.db.prepare(
      `INSERT INTO address_usage (month_key, metric, count, updated_at)
       VALUES (?, ?, 1, ?)
       ON CONFLICT(month_key, metric) DO UPDATE SET
         count = address_usage.count + 1,
         updated_at = excluded.updated_at
       WHERE address_usage.count < ?`,
    );
  }

  getMonthlyCounts(monthKey: string): Record<AddressUsageMetric, number> {
    const rows = this.selectMonthlyStmt.all(monthKey) as UsageRow[];
    const baseline: Record<AddressUsageMetric, number> = {
      autocomplete_requests: 0,
      place_details_requests: 0,
    };

    for (const row of rows) {
      baseline[row.metric] = row.count;
    }

    return baseline;
  }

  tryReserveRequest(
    monthKey: string,
    metric: AddressUsageMetric,
    cap: number,
  ): boolean {
    if (!Number.isSafeInteger(cap) || cap < 1) {
      throw new Error(`Invalid monthly cap for ${metric}.`);
    }

    try {
      const result = this.reserveStmt.run(
        monthKey,
        metric,
        new Date().toISOString(),
        cap,
      );
      return result.changes === 1;
    } catch (error) {
      this.logger.warn(
        `Failed to reserve address usage for ${metric} (${safeErrorCode(error)}).`,
      );
      throw error;
    }
  }

  onModuleDestroy(): void {
    if (this.db.open) {
      this.db.close();
    }
  }
}

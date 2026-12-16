import { Logger, type OnModuleDestroy } from '@nestjs/common';
import { Pool, type PoolClient } from 'pg';
import { safeErrorCode } from '../logging/safe-error-code';
import type { AddressUsageStore } from './addresses.repository';
import type { AddressUsageMetric } from './addresses.types';

interface AddressScope {
  companyId: string;
  issuer: string;
  subject: string;
  accountKey: string;
}

export async function findPostgresAddressAccount(
  db: PoolClient,
  companyId: string,
  accountKey: string,
): Promise<string | undefined> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM crm_usage.address_accounts
     WHERE company_id = $1 AND provider = 'google' AND account_key = $2`,
    [companyId, accountKey],
  );
  return rows[0]?.id;
}

export async function reservePostgresAddressRequest(
  db: PoolClient,
  accountId: string,
  monthKey: string,
  metric: AddressUsageMetric,
  cap: number,
): Promise<boolean> {
  if (!Number.isSafeInteger(cap) || cap < 1) {
    throw new Error(`Invalid monthly cap for ${metric}.`);
  }
  const { rows } = await db.query<{ reserved: boolean }>(
    'SELECT crm_usage.reserve_address_request($1, $2, $3, $4) AS reserved',
    [accountId, monthKey, metric, cap],
  );
  return rows[0].reserved;
}

export class PostgresAddressesUsageRepository
  implements AddressUsageStore, OnModuleDestroy
{
  private readonly pool: Pool;

  // Fixed identity for the legacy address route's local provider rehearsal.
  constructor(
    connectionString: string,
    private readonly scope: AddressScope,
  ) {
    this.pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
    const logger = new Logger(PostgresAddressesUsageRepository.name);
    this.pool.on('error', (error) => {
      logger.warn(`Address usage connection failed (${safeErrorCode(error)}).`);
    });
  }

  async getMonthlyCounts(
    monthKey: string,
  ): Promise<Record<AddressUsageMetric, number>> {
    return this.withAccount(async (client, accountId) => {
      const { rows } = await client.query<{
        metric: AddressUsageMetric;
        count: string;
      }>(
        `SELECT metric, count FROM crm_usage.address_monthly
         WHERE company_id = $1 AND account_id = $2 AND month_key = $3`,
        [this.scope.companyId, accountId, monthKey],
      );
      const counts = { autocomplete_requests: 0, place_details_requests: 0 };
      for (const { metric, count } of rows) counts[metric] = Number(count);
      return counts;
    });
  }

  async tryReserveRequest(
    monthKey: string,
    metric: AddressUsageMetric,
    cap: number,
  ): Promise<boolean> {
    return this.withAccount((client, accountId) =>
      reservePostgresAddressRequest(client, accountId, monthKey, metric, cap),
    );
  }

  private async withAccount<T>(
    run: (client: PoolClient, accountId: string) => Promise<T>,
  ): Promise<T> {
    const { companyId, issuer, subject, accountKey } = this.scope;
    const client = await this.pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE ecogrand_runtime');
      await client.query(
        `SELECT set_config('crm.company_id', $1, true),
                set_config('crm.identity_issuer', $2, true),
                set_config('crm.identity_subject', $3, true)`,
        [companyId, issuer, subject],
      );
      const accountId = await findPostgresAddressAccount(
        client,
        companyId,
        accountKey,
      );
      if (!accountId) throw new Error('Address usage account unavailable.');
      const result = await run(client, accountId);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw error;
    } finally {
      client.release(discard);
    }
  }

  onModuleDestroy(): Promise<void> {
    return this.pool.end();
  }
}

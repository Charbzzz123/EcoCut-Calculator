import { ForbiddenException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';

export interface CompanyScope {
  companyId: string;
  issuer: string;
  subject: string;
}

export async function withOwnerCompanyTransaction<T>(
  pool: Pool,
  scope: CompanyScope,
  mode: 'read' | 'write',
  run: (client: PoolClient) => Promise<T>,
) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query(
      mode === 'read'
        ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'
        : 'BEGIN',
    );
    await client.query('SET LOCAL ROLE ecogrand_runtime');
    await client.query(
      `SELECT set_config('crm.company_id', $1, true),
              set_config('crm.identity_issuer', $2, true),
              set_config('crm.identity_subject', $3, true)`,
      [scope.companyId, scope.issuer, scope.subject],
    );
    if (mode === 'write') {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('job-runs:' || $1::uuid::text, 0))",
        [scope.companyId],
      );
    }
    const access = await client.query<{ role: string | null }>(
      'SELECT crm_access.active_company_role($1) AS role',
      [scope.companyId],
    );
    if (access.rows[0]?.role !== 'owner') throw new ForbiddenException();

    const result = await run(client);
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

import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { safeErrorCode } from '../logging/safe-error-code';
import { createSyntheticPostgresPool } from './synthetic-postgres.config';

export const COMPANY_LOGIN_PRIVILEGES_SQL = `
        SELECT NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
          AND pg_has_role(session_user, 'ecogrand_runtime', 'MEMBER')
          AND NOT pg_has_role(session_user, 'ecogrand_access_admin', 'MEMBER')
          AND NOT EXISTS (SELECT FROM pg_roles runtime WHERE runtime.rolname='ecogrand_runtime'
            AND (runtime.rolcanlogin OR runtime.rolsuper OR runtime.rolcreatedb OR runtime.rolcreaterole OR runtime.rolreplication OR runtime.rolbypassrls
              OR EXISTS (SELECT FROM pg_auth_members m WHERE m.member=runtime.oid)))
          AND NOT EXISTS (SELECT FROM pg_namespace n WHERE n.nspname IN ('crm_access','crm_entries','crm_crew','crm_usage','crm_communications','crm_finance','crm_inventory')
            AND pg_has_role(session_user,n.nspowner,'MEMBER'))
          AND NOT EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
            WHERE n.nspname IN ('crm_access','crm_entries','crm_crew','crm_usage','crm_communications','crm_finance','crm_inventory')
              AND pg_has_role(session_user,p.proowner,'MEMBER'))
          AND NOT EXISTS (SELECT FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid
            WHERE m.member=r.oid AND parent.rolname <> 'ecogrand_runtime')
          AND NOT EXISTS (SELECT FROM pg_database d WHERE d.datname=current_database() AND pg_has_role(session_user,d.datdba,'MEMBER'))
          AND NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname IN ('crm_access','crm_entries','crm_crew','crm_usage','crm_communications','crm_finance','crm_inventory')
              AND pg_has_role(session_user,c.relowner,'MEMBER')) AS safe
        FROM pg_roles r WHERE r.rolname=session_user
      `;

export function parseCompanyDatabaseUrl(value: string | undefined): string {
  let url: URL;
  try {
    url = new URL(value ?? '');
  } catch {
    throw new Error('Company PostgreSQL configuration is invalid.');
  }
  // Query parameters can override TLS settings in the pg connection string.
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    url.pathname.length <= 1 ||
    url.search ||
    url.hash
  ) {
    throw new Error('Company PostgreSQL configuration is invalid.');
  }
  return url.href;
}

export async function createCompanyPostgresPool(
  env: NodeJS.ProcessEnv = process.env,
): Promise<Pool | null> {
  if (env.NODE_ENV !== 'production') return createSyntheticPostgresPool(env);
  if (env.ECOGRAND_SYNTHETIC_JOB_RUNS_DATABASE_URL)
    throw new Error('Synthetic PostgreSQL is unavailable in production.');
  const connectionString = parseCompanyDatabaseUrl(env.ECOGRAND_DATABASE_URL);
  const pool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: true },
    max: 4,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  });
  const logger = new Logger('CompanyPostgres');
  pool.on('error', (error) =>
    logger.warn('PostgreSQL connection failed (' + safeErrorCode(error) + ').'),
  );
  try {
    const client = await pool.connect();
    try {
      const { rows } = await client.query<{ safe: boolean }>(
        COMPANY_LOGIN_PRIVILEGES_SQL,
      );
      if (rows[0]?.safe !== true)
        throw new Error('Company PostgreSQL login has unsafe privileges.');
    } finally {
      client.release();
    }
    return pool;
  } catch (error) {
    await pool.end();
    throw error;
  }
}

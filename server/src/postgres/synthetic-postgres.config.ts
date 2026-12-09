import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { safeErrorCode } from '../logging/safe-error-code';

const logger = new Logger('SyntheticPostgres');

export function createSyntheticPostgresPool(
  env: NodeJS.ProcessEnv = process.env,
): Pool | null {
  const connectionString = env.ECOGRAND_SYNTHETIC_JOB_RUNS_DATABASE_URL?.trim();
  if (!connectionString) return null;

  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('Synthetic job runs require a local test database URL.');
  }

  if (
    !['development', 'test'].includes(env.NODE_ENV ?? '') ||
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/^\/ecogrand_test_[a-z0-9_]+$/.test(url.pathname) ||
    url.search.length > 0 ||
    url.hash.length > 0
  ) {
    throw new Error('Synthetic job runs require a local test database.');
  }

  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    max: 4,
  });
  pool.on('error', (error) => {
    logger.warn(`PostgreSQL connection failed (${safeErrorCode(error)}).`);
  });
  return pool;
}

import { parseCompanyDatabaseUrl } from '../postgres/company-postgres.config';

export function assertApiRuntimeCanStart(
  nodeEnvironment = process.env.NODE_ENV,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (
    nodeEnvironment !== undefined &&
    !['development', 'test', 'production'].includes(nodeEnvironment)
  ) {
    throw new Error('Unsupported API runtime environment.');
  }
  if (nodeEnvironment !== 'production') return;
  if (
    Object.keys(env).some(
      (key) => key.startsWith('ECOGRAND_SYNTHETIC_') && !!env[key]?.trim(),
    )
  ) {
    throw new Error('Synthetic configuration is forbidden in production.');
  }
  if (
    !env.ENTRA_API_AUDIENCE?.trim() ||
    !env.ENTRA_OPENID_CONFIGURATION_URL?.trim()
  ) {
    throw new Error('Production Entra API verification must be configured.');
  }
  parseCompanyDatabaseUrl(env.ECOGRAND_DATABASE_URL);
}

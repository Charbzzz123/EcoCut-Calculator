import { createSyntheticPostgresPool } from './synthetic-postgres.config';

describe('createSyntheticPostgresPool', () => {
  const env = (values: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
    ...values,
    NODE_ENV: values.NODE_ENV ?? 'test',
  });

  it('leaves PostgreSQL disabled when no synthetic URL is configured', () => {
    expect(createSyntheticPostgresPool(env())).toBeNull();
  });

  it('accepts only a local disposable ecogrand_test database', async () => {
    const pool = createSyntheticPostgresPool(
      env({
        ECOGRAND_SYNTHETIC_JOB_RUNS_DATABASE_URL:
          'postgresql://user:password@localhost:5432/ecogrand_test_jobs',
      }),
    );
    expect(pool).not.toBeNull();
    await pool?.end();
  });

  it.each([
    [
      'remote host',
      'postgresql://user:password@db.example.com:5432/ecogrand_test_jobs',
      'test',
    ],
    [
      'production mode',
      'postgresql://user:password@localhost:5432/ecogrand_test_jobs',
      'production',
    ],
    [
      'non-test database name',
      'postgresql://user:password@localhost:5432/customer_data',
      'test',
    ],
    [
      'connection options',
      'postgresql://user:password@localhost:5432/ecogrand_test_jobs?sslmode=require',
      'test',
    ],
  ])('rejects %s', (_case, connectionString, nodeEnvironment) => {
    expect(() =>
      createSyntheticPostgresPool(
        env({
          NODE_ENV: nodeEnvironment,
          ECOGRAND_SYNTHETIC_JOB_RUNS_DATABASE_URL: connectionString,
        }),
      ),
    ).toThrow('Synthetic job runs require a local test database.');
  });
});

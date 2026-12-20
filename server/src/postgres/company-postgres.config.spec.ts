import { Pool } from 'pg';
import {
  createCompanyPostgresPool,
  parseCompanyDatabaseUrl,
} from './company-postgres.config';

jest.mock('pg', () => ({ Pool: jest.fn() }));

describe('company PostgreSQL configuration', () => {
  const query = jest.fn();
  const release = jest.fn();
  const end = jest.fn();
  const connect = jest.fn();
  beforeEach(() => {
    jest.resetAllMocks();
    connect.mockResolvedValue({ query, release });
    query.mockResolvedValue({ rows: [{ safe: true }] });
    jest
      .mocked(Pool)
      .mockImplementation(
        () => ({ connect, end, on: jest.fn() }) as unknown as Pool,
      );
  });
  it.each([
    undefined,
    '',
    'https://example.test/db',
    'postgres://host/db',
    'postgres://user@host/',
    'postgres://user@host/db?sslmode=disable',
    'postgres://user@host/db#fragment',
  ])('rejects invalid configuration %s', (value) => {
    expect(() => parseCompanyDatabaseUrl(value)).toThrow(
      'configuration is invalid',
    );
  });
  it('requires verified TLS and a restricted runtime login in production', async () => {
    const pool = await createCompanyPostgresPool({
      NODE_ENV: 'production',
      ECOGRAND_DATABASE_URL: 'postgres://runtime@db.example/crm',
    });
    expect(pool).toBeTruthy();
    expect(Pool).toHaveBeenCalledWith(
      expect.objectContaining({ ssl: { rejectUnauthorized: true } }),
    );
    expect(query).toHaveBeenCalledWith(expect.stringContaining('pg_has_role'));
    expect(release).toHaveBeenCalled();
  });
  it('closes unsafe pools before exposing them', async () => {
    query.mockResolvedValue({ rows: [{ safe: false }] });
    await expect(
      createCompanyPostgresPool({
        NODE_ENV: 'production',
        ECOGRAND_DATABASE_URL: 'postgres://runtime@db.example/crm',
      }),
    ).rejects.toThrow('unsafe privileges');
    expect(release).toHaveBeenCalled();
    expect(end).toHaveBeenCalled();
  });
  it('rejects synthetic credentials in production', async () => {
    await expect(
      createCompanyPostgresPool({
        NODE_ENV: 'production',
        ECOGRAND_SYNTHETIC_JOB_RUNS_DATABASE_URL: 'anything',
      }),
    ).rejects.toThrow('Synthetic');
    expect(Pool).not.toHaveBeenCalled();
  });
});

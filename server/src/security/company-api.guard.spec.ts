import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier';
import { API_ACCESS } from './api-access';
import { CompanyApiGuard } from './company-api.guard';

describe('company API access boundary', () => {
  const companyId = '00000000-0000-4000-8000-000000000001';
  const identity = { issuer: 'issuer', subject: 'subject' };
  const handler = () => undefined;
  class Controller {}
  const verifyAuthorization = jest.fn();
  const query = jest.fn();
  const release = jest.fn();
  const pool = { connect: jest.fn() };
  const reflector = new Reflector();
  const guard = new CompanyApiGuard(
    reflector,
    { verifyAuthorization } as unknown as EntraTokenVerifier,
    pool as unknown as Pool,
  );
  const context = (params: Record<string, string> = { companyId }) =>
    ({
      getHandler: () => handler,
      getClass: () => Controller,
      switchToHttp: () => ({
        getResponse: () => ({ setHeader: jest.fn() }),
        getRequest: () => ({
          params,
          headers: {
            authorization: 'Bearer signed',
            'x-operator-role': 'owner',
            'x-company-id': companyId,
          },
        }),
      }),
    }) as unknown as ExecutionContext;
  const access = (value: string) =>
    Reflect.defineMetadata(API_ACCESS, value, Controller);
  beforeEach(() => {
    Reflect.deleteMetadata(API_ACCESS, Controller);
    jest.resetAllMocks();
    verifyAuthorization.mockResolvedValue(identity);
    pool.connect.mockResolvedValue({ query, release });
    query.mockImplementation((sql: string) =>
      Promise.resolve({
        rows: sql.includes('active_company_role') ? [{ role: 'owner' }] : [],
      }),
    );
  });
  it('denies unclassified legacy and future routes by default', async () => {
    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(verifyAuthorization).not.toHaveBeenCalled();
  });
  it('allows explicitly public routes', async () => {
    access('public');
    await expect(guard.canActivate(context())).resolves.toBe(true);
  });
  it('requires verified identity and checks membership in a scoped transaction', async () => {
    access('company-owner');
    await expect(guard.canActivate(context())).resolves.toBe(true);
    expect(verifyAuthorization).toHaveBeenCalledWith('Bearer signed');
    expect(query).toHaveBeenCalledWith(expect.stringContaining('set_config'), [
      companyId,
      identity.issuer,
      identity.subject,
    ]);
    expect(query).toHaveBeenCalledWith('COMMIT');
    expect(release).toHaveBeenCalledWith(false);
  });
  it('rejects invalid tokens before accessing the pool', async () => {
    access('company-owner');
    verifyAuthorization.mockRejectedValue(new UnauthorizedException());
    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(pool.connect).not.toHaveBeenCalled();
  });
  it('rejects malformed company IDs and missing storage', async () => {
    access('company-owner');
    await expect(
      guard.canActivate(context({ companyId: 'other' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const unavailable = new CompanyApiGuard(
      reflector,
      { verifyAuthorization } as unknown as EntraTokenVerifier,
      null,
    );
    await expect(unavailable.canActivate(context())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
  it.each([null, 'employee'])(
    'denies inactive or insufficient membership %s',
    async (role) => {
      access('company-owner');
      query.mockImplementation((sql: string) =>
        Promise.resolve({
          rows: sql.includes('active_company_role') ? [{ role }] : [],
        }),
      );
      await expect(guard.canActivate(context())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(query).toHaveBeenCalledWith('ROLLBACK');
      expect(query).not.toHaveBeenCalledWith('COMMIT');
    },
  );
  it('discards a connection when rollback fails', async () => {
    access('company-owner');
    query
      .mockRejectedValueOnce(new Error('connection'))
      .mockRejectedValueOnce(new Error('rollback'));
    await expect(guard.canActivate(context())).rejects.toThrow('connection');
    expect(release).toHaveBeenCalledWith(true);
  });
});

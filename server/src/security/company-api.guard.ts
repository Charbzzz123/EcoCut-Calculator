import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { withOwnerCompanyTransaction } from '../postgres/company-transaction';
import { API_ACCESS, ApiAccess } from './api-access';

@Injectable()
export class CompanyApiGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<ApiAccess>(API_ACCESS, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (access === 'public') return true;
    if (access === 'authenticated') {
      const request = context.switchToHttp().getRequest<Request>();
      await this.verifier.verifyAuthorization(request.headers.authorization);
      context
        .switchToHttp()
        .getResponse<Response>()
        .setHeader('Cache-Control', 'no-store');
      return true;
    }
    // New routes are denied by default. Legacy stores have no company boundary.
    if (access !== 'company-owner') throw new ForbiddenException();
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Cache-Control', 'no-store');
    const request = context.switchToHttp().getRequest<Request>();
    const identity = await this.verifier.verifyAuthorization(
      request.headers.authorization,
    );
    const companyId = request.params.companyId;
    if (
      typeof companyId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        companyId,
      )
    ) {
      throw new ForbiddenException();
    }
    if (!this.pool) throw new ServiceUnavailableException();
    await withOwnerCompanyTransaction(
      this.pool,
      { ...identity, companyId },
      'read',
      () => Promise.resolve(),
    );
    // Mutations also check membership inside their own transaction.
    return true;
  }
}

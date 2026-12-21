import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier';
import { CompanyOwnerApi } from '../security/api-access';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { cashAccounts, cashCommand } from './postgres-cash';
function invalid(): never {
  throw new BadRequestException('Check cash details.');
}
function text(v: unknown, max: number) {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max)
    return invalid();
  return v.trim();
}
function uuid(v: unknown) {
  const s = text(v, 36).toLowerCase();
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      s,
    )
  )
    return invalid();
  return s;
}
function day(v: unknown) {
  const s = text(v, 10),
    d = new Date(s + 'T00:00:00Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    s.startsWith('0000') ||
    !Number.isFinite(d.getTime()) ||
    d.toISOString().slice(0, 10) !== s ||
    s > new Date().toISOString().slice(0, 10)
  )
    return invalid();
  return s;
}
function amount(v: unknown, min: number) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min)
    return invalid();
  return v;
}
@CompanyOwnerApi()
@Controller('finance/postgres/companies/:companyId/cash')
export class FinanceCashController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}
  private async context(auth: string, companyId: string) {
    const identity = await this.verifier.verifyAuthorization(auth);
    if (!this.pool) throw new ServiceUnavailableException();
    return { pool: this.pool, scope: { ...identity, companyId } };
  }
  @Get()
  async read(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Query('on') on?: string,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return cashAccounts(
      pool,
      scope,
      day(on || new Date().toISOString().slice(0, 10)),
    );
  }
  @Post('commands')
  async command(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Body() body: unknown,
  ) {
    const { pool, scope } = await this.context(auth, company);
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return invalid();
    const b = body as Record<string, unknown>,
      id = uuid(b['id']),
      kind = b['kind'],
      effectiveOn = day(b['effectiveOn']);
    const note =
      b['note'] == null || b['note'] === '' ? null : text(b['note'], 1000);
    const base = {
      id,
      effectiveOn,
      note,
      fromAccount: null,
      toAccount: null,
      cents: null,
      accountId: null,
      contractId: null,
      targetId: null,
      tenders: [],
    };
    if (kind === 'split') {
      if (
        !Array.isArray(b['tenders']) ||
        b['tenders'].length < 1 ||
        b['tenders'].length > 10
      )
        return invalid();
      const tenders = b['tenders'].map((v: unknown) => {
        if (!v || typeof v !== 'object') return invalid();
        const t = v as Record<string, unknown>,
          method = text(t['method'], 20);
        if (!['cash', 'e-transfer', 'card', 'cheque', 'other'].includes(method))
          return invalid();
        return {
          id: uuid(t['id']),
          accountId: uuid(t['accountId']),
          cents: amount(t['cents'], 1),
          method,
        };
      });
      return cashCommand(pool, scope, {
        ...base,
        kind,
        effectiveOn,
        contractId: uuid(b['contractId']),
        tenders,
      });
    }
    if (kind === 'reversal') {
      if (!note) return invalid();
      return cashCommand(pool, scope, {
        ...base,
        kind,
        targetId: uuid(b['targetId']),
        note,
      });
    }
    if (kind === 'count')
      return cashCommand(pool, scope, {
        ...base,
        kind,
        accountId: uuid(b['accountId']),
        cents: amount(b['cents'], 0),
      });
    if (kind !== 'transfer' && kind !== 'funding' && kind !== 'withdrawal')
      return invalid();
    if (!note) return invalid();
    const fromAccount = kind === 'funding' ? null : uuid(b['fromAccount']);
    const toAccount = kind === 'withdrawal' ? null : uuid(b['toAccount']);
    if (fromAccount && fromAccount === toAccount) return invalid();
    return cashCommand(pool, scope, {
      ...base,
      kind,
      note,
      fromAccount,
      toAccount,
      cents: amount(b['cents'], 1),
    });
  }
}

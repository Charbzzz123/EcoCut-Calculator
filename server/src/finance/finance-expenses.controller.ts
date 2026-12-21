import { paymentMethod } from './payment-method';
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
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier';
import { CompanyOwnerApi } from '../security/api-access';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { expenseCommand, expenseRegister } from './postgres-expenses';

function invalid(): never {
  throw new BadRequestException('Check the expense details.');
}
function text(v: unknown, max: number) {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max)
    return invalid();
  return v.trim();
}
function optional(v: unknown, max: number) {
  return v == null || v === '' ? null : text(v, max);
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
function optionalId(v: unknown) {
  return v == null || v === '' ? null : uuid(v);
}
function date(v: unknown) {
  const s = text(v, 10),
    d = new Date(s + 'T00:00:00Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    s.startsWith('0000') ||
    !Number.isFinite(d.getTime()) ||
    d.toISOString().slice(0, 10) !== s
  )
    return invalid();
  return s;
}
function amount(v: unknown, min: number) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min)
    return invalid();
  return v;
}
function effective(v: unknown) {
  const s = date(v);
  if (s > new Date().toISOString().slice(0, 10)) return invalid();
  return s;
}
@CompanyOwnerApi()
@Controller('finance/postgres/companies/:companyId/expenses')
export class FinanceExpensesController {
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
  async register(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return expenseRegister(pool, scope);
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
    const b = body as Record<string, unknown>;
    const id = uuid(b['id']),
      kind = b['kind'];
    if (!b['data'] || typeof b['data'] !== 'object' || Array.isArray(b['data']))
      return invalid();
    const d = b['data'] as Record<string, unknown>;
    if (kind === 'category')
      return expenseCommand(pool, scope, {
        id,
        kind,
        data: { name: text(d['name'], 100) },
      });
    if (kind === 'bill') {
      const provider = optional(d['provider'], 20),
        invoice = optional(d['invoice'], 100);
      const estimateCents =
        d['estimateCents'] == null ? null : amount(d['estimateCents'], 0);
      if (
        (provider &&
          (!['quo', 'email', 'places', 'entra', 'hosting'].includes(provider) ||
            !invoice)) ||
        (!provider && (invoice || estimateCents !== null))
      )
        return invalid();
      const accountId = optionalId(d['accountId']);
      const effectiveOn = accountId ? effective(d['effectiveOn']) : null;
      return expenseCommand(pool, scope, {
        id,
        kind,
        data: {
          categoryId: uuid(d['categoryId']),
          supplier: text(d['supplier'], 150),
          reference: optional(d['reference'], 100),
          description: text(d['description'], 300),
          dueOn: date(d['dueOn']),
          cents: amount(d['cents'], 1),
          jobId: optional(d['jobId'], 200),
          assetId: optionalId(d['assetId']),
          provider,
          invoice,
          estimateCents,
          accountId,
          effectiveOn,
          ...(accountId && paymentMethod(d['method'])
            ? { method: paymentMethod(d['method']) }
            : {}),
        },
      });
    }
    if (kind === 'payment')
      return expenseCommand(pool, scope, {
        id,
        kind,
        data: {
          billId: uuid(d['billId']),
          accountId: uuid(d['accountId']),
          cents: amount(d['cents'], 1),
          effectiveOn: effective(d['effectiveOn']),
          targetId: null,
          ...(paymentMethod(d['method'])
            ? { method: paymentMethod(d['method']) }
            : {}),
          note: optional(d['note'], 1000),
        },
      });
    if (kind === 'reversal')
      return expenseCommand(pool, scope, {
        id,
        kind,
        data: {
          billId: uuid(d['billId']),
          targetId: uuid(d['targetId']),
          effectiveOn: effective(d['effectiveOn']),
          note: text(d['note'], 1000),
        },
      });
    return invalid();
  }
}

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
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { CompanyOwnerApi } from '../security/api-access';
import {
  stockCommand,
  stockRegister,
  type StockCommand,
} from './postgres-stock';

function invalid(): never {
  throw new BadRequestException('Check stock details.');
}
function text(v: unknown, max: number): string {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max)
    return invalid();
  return v.trim();
}
function uuid(v: unknown): string {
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
function integer(v: unknown, min: number): number {
  if (
    typeof v !== 'number' ||
    !Number.isSafeInteger(v) ||
    v < min ||
    v > 1000000000
  )
    return invalid();
  return v;
}
function day(v: unknown): string {
  const s = text(v, 10),
    d = new Date(s + 'T00:00:00Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(d.getTime()) ||
    d.toISOString().slice(0, 10) !== s ||
    s > new Date().toISOString().slice(0, 10)
  )
    return invalid();
  return s;
}
export function parseStock(body: unknown): StockCommand {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return invalid();
  const b = body as Record<string, unknown>,
    kind = b['kind'];
  if (
    kind !== 'setup' &&
    kind !== 'opening' &&
    kind !== 'receipt' &&
    kind !== 'use' &&
    kind !== 'return' &&
    kind !== 'adjustment' &&
    kind !== 'reversal'
  )
    return invalid();
  const cmd: StockCommand = {
    id: uuid(b['id']),
    kind,
    unit: null,
    minimum: null,
    delta: null,
    effectiveOn: null,
    reason: null,
    jobId: null,
    repairId: null,
    expenseId: null,
    targetId: null,
  };
  if (kind === 'setup') {
    cmd.unit = text(b['unit'], 30);
    cmd.minimum = integer(b['minimum'], 0);
    return cmd;
  }
  cmd.effectiveOn = day(b['effectiveOn']);
  cmd.reason = text(b['reason'], 1000);
  if (kind === 'reversal' || kind === 'return')
    cmd.targetId = uuid(b['targetId']);
  if (kind !== 'reversal') {
    const n = integer(b['quantity'], kind === 'opening' ? 0 : 1);
    if (kind === 'adjustment') {
      if (b['direction'] !== 'increase' && b['direction'] !== 'decrease')
        return invalid();
      cmd.delta = b['direction'] === 'decrease' ? -n : n;
    } else cmd.delta = kind === 'use' ? -n : n;
  }
  if (kind === 'use') {
    cmd.jobId =
      b['jobId'] == null || b['jobId'] === '' ? null : text(b['jobId'], 150);
    cmd.repairId = optionalId(b['repairId']);
  }
  if (kind === 'receipt') cmd.expenseId = optionalId(b['expenseId']);
  return cmd;
}
@CompanyOwnerApi()
@Controller('inventory/postgres/companies/:companyId/stock')
export class StockController {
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
  ) {
    const { pool, scope } = await this.context(auth, company);
    return stockRegister(pool, scope);
  }
  @Post(':id/commands')
  async command(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id', ParseUUIDPipe) item: string,
    @Body() body: unknown,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return stockCommand(pool, scope, item, parseStock(body));
  }
}

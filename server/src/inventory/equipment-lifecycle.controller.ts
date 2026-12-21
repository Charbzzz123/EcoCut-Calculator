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
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { CompanyOwnerApi } from '../security/api-access';
import { paymentMethod } from '../finance/payment-method';
import {
  dueEquipment,
  equipmentLifecycle,
  lifecycleCommand,
  type LifecycleCommand,
} from './postgres-lifecycle';
function invalid(): never {
  throw new BadRequestException('Check equipment details.');
}
function obj(v: unknown) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return invalid();
  return v as Record<string, unknown>;
}
function text(v: unknown, max: number) {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max)
    return invalid();
  return v.trim();
}
function opt(v: unknown, max: number) {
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
function optId(v: unknown) {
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
function actual(v: unknown) {
  const s = date(v);
  if (s > new Date().toISOString().slice(0, 10)) return invalid();
  return s;
}
function optDate(v: unknown) {
  return v == null || v === '' ? null : date(v);
}
function amount(v: unknown) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1)
    return invalid();
  return v;
}
@CompanyOwnerApi()
@Controller('inventory/postgres/companies/:companyId/lifecycle')
export class EquipmentLifecycleController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}
  private async context(auth: string, companyId: string) {
    const identity = await this.verifier.verifyAuthorization(auth);
    if (!this.pool) throw new ServiceUnavailableException();
    return { pool: this.pool, scope: { ...identity, companyId } };
  }
  @Get('due')
  async due(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Query('on') on?: string,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return dueEquipment(
      pool,
      scope,
      on ? date(on) : new Date().toISOString().slice(0, 10),
    );
  }
  @Get(':id')
  async read(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return equipmentLifecycle(pool, scope, id);
  }
  @Post(':id/commands')
  async command(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id', ParseUUIDPipe) item: string,
    @Body() body: unknown,
  ) {
    const { pool, scope } = await this.context(auth, company);
    const b = obj(body),
      d = obj(b['data']),
      id = uuid(b['id']),
      kind = b['kind'];
    let cmd: LifecycleCommand;
    if (kind === 'work') {
      const type = d['kind'];
      if (type !== 'purchase' && type !== 'repair' && type !== 'service')
        return invalid();
      const workedOn = actual(d['workedOn']),
        completedOn = optDate(d['completedOn']),
        nextDue = optDate(d['nextDue']),
        downtimeStart = optDate(d['downtimeStart']),
        downtimeEnd = optDate(d['downtimeEnd']),
        expenseId = optId(d['expenseId']);
      if (
        (completedOn &&
          (completedOn < workedOn ||
            completedOn > new Date().toISOString().slice(0, 10))) ||
        (nextDue && nextDue < (completedOn || workedOn)) ||
        (downtimeEnd && (!downtimeStart || downtimeEnd < downtimeStart)) ||
        (type === 'purchase' && !expenseId && !b['expense'])
      )
        return invalid();
      cmd = {
        id,
        kind,
        data: {
          kind: type,
          workedOn,
          completedOn,
          nextDue,
          downtimeStart,
          downtimeEnd,
          expenseId,
          description: text(d['description'], 500),
        },
      };
      if (b['expense']) {
        const e = obj(b['expense']),
          accountId = optId(e['accountId']);
        cmd.expense = {
          categoryId: uuid(e['categoryId']),
          supplier: text(e['supplier'], 150),
          description: text(e['description'], 300),
          dueOn: date(e['dueOn']),
          cents: amount(e['cents']),
          reference: opt(e['reference'], 100),
          accountId,
          effectiveOn: accountId ? actual(e['effectiveOn']) : null,
        };
      }
    } else if (kind === 'complete-work') {
      cmd = {
        id,
        kind,
        data: {
          targetId: uuid(d['targetId']),
          completedOn: actual(d['completedOn']),
        },
      };
    } else if (kind === 'reverse-work')
      cmd = {
        id,
        kind,
        data: {
          targetId: uuid(d['targetId']),
          effectiveOn: actual(d['effectiveOn']),
          reason: text(d['reason'], 1000),
        },
      };
    else if (kind === 'sale')
      cmd = {
        id,
        kind,
        data: {
          soldOn: actual(d['soldOn']),
          cents: amount(d['cents']),
          reference: text(d['reference'], 100),
        },
      };
    else if (kind === 'cancel-sale')
      cmd = {
        id,
        kind,
        data: {
          saleId: uuid(d['saleId']),
          effectiveOn: actual(d['effectiveOn']),
          reason: text(d['reason'], 1000),
        },
      };
    else if (kind === 'receipt')
      cmd = {
        id,
        kind,
        data: {
          saleId: uuid(d['saleId']),
          accountId: uuid(d['accountId']),
          cents: amount(d['cents']),
          effectiveOn: actual(d['effectiveOn']),
          method: paymentMethod(d['method']),
          targetId: null,
          reason: opt(d['reason'], 1000),
        },
      };
    else if (kind === 'reverse-receipt')
      cmd = {
        id,
        kind,
        data: {
          saleId: uuid(d['saleId']),
          targetId: uuid(d['targetId']),
          effectiveOn: actual(d['effectiveOn']),
          reason: text(d['reason'], 1000),
        },
      };
    else return invalid();
    return lifecycleCommand(pool, scope, item, cmd);
  }
}

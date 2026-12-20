import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier';
import { CompanyOwnerApi } from '../security/api-access';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import {
  changeInventory,
  itemHistory,
  listCategories,
  listItems,
  type CategoryInput,
  type ItemInput,
} from './postgres-inventory';

function invalid(): never {
  throw new BadRequestException('Check the inventory details.');
}
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return invalid();
  return v as Record<string, unknown>;
}
function text(v: unknown, max: number) {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max)
    return invalid();
  return v.trim();
}
function optional(v: unknown, max: number) {
  return v === null || v === undefined || v === '' ? null : text(v, max);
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
function date(v: unknown) {
  const s = optional(v, 10);
  if (!s) return null;
  const d = new Date(s + 'T00:00:00Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    s.startsWith('0000') ||
    !Number.isFinite(d.getTime()) ||
    d.toISOString().slice(0, 10) !== s
  )
    return invalid();
  return s;
}
function revision(v: unknown) {
  if (
    typeof v !== 'number' ||
    !Number.isSafeInteger(v) ||
    v < 1 ||
    v > 2147483646
  )
    return invalid();
  return v;
}
function category(v: unknown): CategoryInput {
  const d = object(v);
  if (typeof d['archived'] !== 'boolean') return invalid();
  return { name: text(d['name'], 100), archived: d['archived'] };
}
function item(v: unknown, id: string): ItemInput {
  const d = object(v);
  const tracking = d['tracking'],
    status = d['status'];
  if (tracking !== 'individual' && tracking !== 'quantity') return invalid();
  if (
    status !== 'active' &&
    status !== 'out-of-service' &&
    status !== 'retired' &&
    status !== 'sold'
  )
    return invalid();
  const manufacturedOn = date(d['manufacturedOn']),
    acquiredOn = date(d['acquiredOn']);
  const today = new Date().toISOString().slice(0, 10);
  if (
    (manufacturedOn && manufacturedOn > today) ||
    (acquiredOn && acquiredOn > today) ||
    (manufacturedOn && acquiredOn && manufacturedOn > acquiredOn)
  )
    return invalid();
  return {
    tag: optional(d['tag'], 100) ?? 'EQ-' + id.toUpperCase(),
    name: text(d['name'], 150),
    categoryId: uuid(d['categoryId']),
    tracking,
    status,
    manufacturedOn,
    acquiredOn,
    employeeId: optional(d['employeeId'], 200),
    serial: optional(d['serial'], 150),
    location: optional(d['location'], 150),
    model: optional(d['model'], 150),
    warrantyUntil: date(d['warrantyUntil']),
    notes: optional(d['notes'], 2000),
  };
}
@CompanyOwnerApi()
@Controller('inventory/postgres/companies/:companyId')
export class InventoryController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}
  private async context(auth: string | undefined, companyId: string) {
    const identity = await this.verifier.verifyAuthorization(auth);
    if (!this.pool) throw new ServiceUnavailableException();
    return { pool: this.pool, scope: { ...identity, companyId } };
  }
  @Get('categories')
  async categories(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return listCategories(pool, scope);
  }
  @Get('items')
  async items(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Query('after') after?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('unassigned') unassigned?: string,
  ) {
    const { pool, scope } = await this.context(auth, company);
    if (
      status &&
      !['active', 'out-of-service', 'retired', 'sold'].includes(status)
    )
      return invalid();
    return listItems(
      pool,
      scope,
      after ? uuid(after) : null,
      search ? text(search, 100) : '',
      status || null,
      unassigned === 'true',
    );
  }
  @Get('items/:id/history')
  async history(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return itemHistory(pool, scope, id);
  }
  @Post('categories')
  async createCategory(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Body() body: unknown,
  ) {
    const { pool, scope } = await this.context(auth, company);
    const b = object(body),
      id = uuid(b['requestId']);
    return changeInventory(pool, scope, id, {
      type: 'category',
      id,
      expectedRevision: null,
      data: category(b['data']),
      reason: null,
    });
  }
  @Patch('categories/:id')
  async updateCategory(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const { pool, scope } = await this.context(auth, company);
    const b = object(body);
    return changeInventory(pool, scope, uuid(b['requestId']), {
      type: 'category',
      id,
      expectedRevision: revision(b['revision']),
      data: category(b['data']),
      reason: optional(b['reason'], 1000),
    });
  }
  @Post('items')
  async createItem(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Body() body: unknown,
  ) {
    const { pool, scope } = await this.context(auth, company);
    const b = object(body),
      id = uuid(b['requestId']),
      data = item(b['data'], id);
    const reason = optional(b['reason'], 1000);
    if (data.status !== 'active' && !reason) return invalid();
    return changeInventory(pool, scope, id, {
      type: 'item',
      id,
      expectedRevision: null,
      data,
      reason,
    });
  }
  @Patch('items/:id')
  async updateItem(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const { pool, scope } = await this.context(auth, company);
    const b = object(body);
    return changeInventory(pool, scope, uuid(b['requestId']), {
      type: 'item',
      id,
      expectedRevision: revision(b['revision']),
      data: item(b['data'], id),
      reason: optional(b['reason'], 1000),
    });
  }
}

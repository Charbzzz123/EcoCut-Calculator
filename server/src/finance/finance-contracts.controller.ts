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
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier';
import { CompanyOwnerApi } from '../security/api-access';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import {
  createFinanceAccount,
  createFinanceContract,
  financeAccounts,
  financeCashActivity,
  financeJobs,
  financeJob,
  postFinanceChange,
  readFinanceContract,
  type ChangeInput,
} from './postgres-contracts';

function invalid(): never {
  throw new BadRequestException('Check the finance details.');
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return invalid();
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    return invalid();
  return value.trim();
}
function uuid(value: unknown): string {
  const s = text(value, 36);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      s,
    )
  )
    return invalid();
  return s.toLowerCase();
}
function date(value: unknown): string {
  const s = text(value, 10);
  const d = new Date(s + 'T00:00:00.000Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    s.startsWith('0000') ||
    !Number.isFinite(d.getTime()) ||
    d.toISOString().slice(0, 10) !== s
  )
    return invalid();
  return s;
}
function cents(value: unknown, minimum = 0): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum
  )
    return invalid();
  return value;
}
function change(value: unknown): ChangeInput {
  const b = object(value);
  const kind = b['kind'];
  if (
    kind !== 'payment' &&
    kind !== 'refund' &&
    kind !== 'amend' &&
    kind !== 'writeoff' &&
    kind !== 'reverse' &&
    kind !== 'cancel'
  )
    return invalid();
  const hasAmount =
    kind === 'payment' ||
    kind === 'refund' ||
    kind === 'amend' ||
    kind === 'writeoff';
  const hasTarget = kind === 'refund' || kind === 'reverse';
  const note =
    kind === 'amend' ||
    kind === 'writeoff' ||
    kind === 'reverse' ||
    kind === 'cancel'
      ? text(b['note'], 1000)
      : typeof b['note'] === 'string' && b['note'].trim()
        ? text(b['note'], 1000)
        : null;
  return {
    id: uuid(b['id']),
    kind,
    cents: hasAmount ? cents(b['cents'], kind === 'amend' ? 0 : 1) : null,
    targetId: hasTarget ? uuid(b['targetId']) : null,
    accountId:
      kind === 'payment' || kind === 'refund' ? uuid(b['accountId']) : null,
    method:
      kind === 'payment' || kind === 'refund'
        ? paymentMethod(b['method'])
        : null,
    effectiveOn: date(b['effectiveOn']),
    note,
  };
}
@CompanyOwnerApi()
@Controller('finance/postgres/companies/:companyId')
export class FinanceContractsController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}
  private async context(authorization: string | undefined, companyId: string) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    return { pool: this.pool, scope: { ...identity, companyId } };
  }
  @Get('accounts')
  async accounts(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return financeAccounts(pool, scope);
  }
  @Post('accounts')
  async addAccount(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Body() body: unknown,
  ) {
    const { pool, scope } = await this.context(auth, company);
    const b = object(body);
    const kind = text(b['kind']);
    if (!['cash', 'bank', 'card'].includes(kind)) return invalid();
    return createFinanceAccount(pool, scope, {
      id: uuid(b['id']),
      name: text(b['name'], 100),
      kind,
      openingCents: cents(b['openingCents']),
      openingOn: date(b['openingOn']),
    });
  }
  @Get('jobs')
  async jobs(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Query('after') after?: string,
    @Query('search') search?: string,
    @Query('outstanding') outstanding?: string,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return financeJobs(
      pool,
      scope,
      after ? text(after, 200) : null,
      search ? text(search, 100) : '',
      outstanding === 'true',
    );
  }
  @Get('cash-activity')
  async cash(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Query('from') from: unknown,
    @Query('to') to: unknown,
    @Query('offset') offset?: string,
  ) {
    const { pool, scope } = await this.context(auth, company);
    const start = date(from),
      end = date(to);
    if (start > end || (offset && !/^\d{1,6}$/.test(offset))) return invalid();
    return financeCashActivity(pool, scope, start, end, Number(offset || 0));
  }
  @Get('job')
  async job(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Query('id') id: unknown,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return financeJob(pool, scope, text(id));
  }
  @Get('contracts/:id')
  async read(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return readFinanceContract(pool, scope, id);
  }
  @Post('contracts')
  async create(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Body() body: unknown,
  ) {
    const { pool, scope } = await this.context(auth, company);
    const b = object(body);
    const acceptedOn = date(b['acceptedOn']);
    const dueOn = b['dueOn'] ? date(b['dueOn']) : null;
    if (dueOn && dueOn < acceptedOn) return invalid();
    return createFinanceContract(pool, scope, {
      id: uuid(b['id']),
      jobId: text(b['jobId']),
      agreedCents: cents(b['agreedCents']),
      acceptedOn,
      dueOn,
    });
  }
  @Post('contracts/:id/changes')
  async post(
    @Headers('authorization') auth: string,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const { pool, scope } = await this.context(auth, company);
    return postFinanceChange(pool, scope, id, change(body));
  }
}

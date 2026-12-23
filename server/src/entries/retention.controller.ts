import {
  startRound,
  listRounds,
  readRound,
  recordOutcome,
} from './postgres-callback-rounds';
import {
  convertCallbackWork,
  readCallbackWork,
} from './postgres-callback-work';
import {
  createReminderSeries,
  listReminderSeries,
  previewReminderSeries,
  updateReminderSeries,
} from './postgres-reminder-series';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { CompanyOwnerApi } from '../security/api-access';
import {
  changeReminder,
  listReminders,
  previewCustomers,
  readPreference,
  preferenceHistory,
  readSeasons,
  saveSeasons,
  setPreference,
} from './postgres-retention';

@CompanyOwnerApi()
@Controller('retention/postgres/companies/:companyId')
export class RetentionController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}
  private async context(auth: string | undefined, companyId: string) {
    const identity = await this.verifier.verifyAuthorization(auth);
    if (!this.pool) throw new ServiceUnavailableException();
    return { pool: this.pool, scope: { ...identity, companyId } };
  }
  @Get('clients/:id')
  @Header('Cache-Control', 'no-store')
  async preference(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id') id: string,
  ) {
    const c = await this.context(auth, company);
    if (!/^[a-f0-9]{64}$/.test(id)) throw new BadRequestException();
    return readPreference(c.pool, c.scope, id);
  }
  @Get('clients/:id/history')
  @Header('Cache-Control', 'no-store')
  async history(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id') id: string,
  ) {
    const c = await this.context(auth, company);
    if (!/^[a-f0-9]{64}$/.test(id)) throw new BadRequestException();
    return preferenceHistory(c.pool, c.scope, id);
  }
  @Post('clients/:id')
  @HttpCode(200)
  async update(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const c = await this.context(auth, company);
    if (!/^[a-f0-9]{64}$/.test(id)) throw new BadRequestException();
    return setPreference(c.pool, c.scope, id, body);
  }
  @Post('reminder-series/preview')
  @HttpCode(200)
  async previewSeries(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Body() body: unknown,
  ) {
    const c = await this.context(auth, company);
    return previewReminderSeries(c.pool, c.scope, body);
  }
  @Get('reminder-series')
  @Header('Cache-Control', 'no-store')
  async series(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
  ) {
    const c = await this.context(auth, company);
    return listReminderSeries(c.pool, c.scope);
  }
  @Post('reminder-series')
  @HttpCode(200)
  async createSeries(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Body() body: unknown,
  ) {
    const c = await this.context(auth, company);
    return createReminderSeries(c.pool, c.scope, body);
  }
  @Post('reminder-series/:id')
  @HttpCode(200)
  async updateSeries(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const c = await this.context(auth, company);
    return updateReminderSeries(c.pool, c.scope, id, body);
  }
  @Get('reminders')
  @Header('Cache-Control', 'no-store')
  async reminders(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
  ) {
    const c = await this.context(auth, company);
    return listReminders(c.pool, c.scope);
  }
  @Post('reminders/:id')
  @HttpCode(200)
  async reminder(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const c = await this.context(auth, company);
    return changeReminder(c.pool, c.scope, id, body);
  }
  @Get('seasons')
  @Header('Cache-Control', 'no-store')
  async seasons(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
  ) {
    const c = await this.context(auth, company);
    return readSeasons(c.pool, c.scope);
  }
  @Post('seasons')
  @HttpCode(200)
  async save(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Body() body: unknown,
  ) {
    const c = await this.context(auth, company);
    return saveSeasons(c.pool, c.scope, body);
  }
  @Get('preview')
  @Header('Cache-Control', 'no-store')
  async preview(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('service') service?: string,
    @Query('after') after?: string,
  ) {
    const c = await this.context(auth, company);
    return previewCustomers(
      c.pool,
      c.scope,
      from,
      to,
      service ?? null,
      after ?? null,
    );
  }
  @Get('rounds')
  @Header('Cache-Control', 'no-store')
  async rounds(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
  ) {
    const c = await this.context(auth, company);
    return listRounds(c.pool, c.scope);
  }
  @Post('rounds/:id')
  @HttpCode(200)
  async start(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const c = await this.context(auth, company);
    return startRound(c.pool, c.scope, id, body);
  }
  @Get('rounds/:id')
  @Header('Cache-Control', 'no-store')
  async round(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id') id: string,
  ) {
    const c = await this.context(auth, company);
    return readRound(c.pool, c.scope, id);
  }
  @Post('rounds/:id/clients/:clientId')
  @HttpCode(200)
  async outcome(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id') id: string,
    @Param('clientId') client: string,
    @Body() body: unknown,
  ) {
    const c = await this.context(auth, company);
    return recordOutcome(c.pool, c.scope, id, client, body);
  }
  @Get('rounds/:id/clients/:clientId/work')
  @Header('Cache-Control', 'no-store')
  async work(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id') id: string,
    @Param('clientId') client: string,
    @Query('service') service?: string,
  ) {
    const c = await this.context(auth, company);
    return readCallbackWork(c.pool, c.scope, id, client, service);
  }
  @Post('rounds/:id/clients/:clientId/work')
  @HttpCode(200)
  async convert(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', ParseUUIDPipe) company: string,
    @Param('id') id: string,
    @Param('clientId') client: string,
    @Body() body: unknown,
  ) {
    const c = await this.context(auth, company);
    return convertCallbackWork(c.pool, c.scope, id, client, body);
  }
}

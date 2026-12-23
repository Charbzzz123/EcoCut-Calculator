import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { PublicApi } from '../security/api-access';

@Controller('health')
export class HealthController {
  constructor(
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Get('live')
  @PublicApi()
  live() {
    return { status: 'ok' };
  }

  @Get('ready')
  @PublicApi()
  async ready() {
    try {
      if (!this.pool) throw new Error('Unavailable');
      const query = { text: 'SELECT 1', query_timeout: 2000 };
      await this.pool.query(query);
      return { status: 'ready' };
    } catch {
      throw new ServiceUnavailableException('Service unavailable');
    }
  }
}

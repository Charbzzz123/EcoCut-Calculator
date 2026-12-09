import { Inject, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import type { Pool } from 'pg';
import { createSyntheticPostgresPool } from './synthetic-postgres.config';

export const SYNTHETIC_POSTGRES_POOL = Symbol('SYNTHETIC_POSTGRES_POOL');

@Injectable()
class SyntheticPostgresLifecycle implements OnModuleDestroy {
  constructor(
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
  }
}

@Module({
  providers: [
    {
      provide: SYNTHETIC_POSTGRES_POOL,
      useFactory: createSyntheticPostgresPool,
    },
    SyntheticPostgresLifecycle,
  ],
  exports: [SYNTHETIC_POSTGRES_POOL],
})
export class SyntheticPostgresModule {}

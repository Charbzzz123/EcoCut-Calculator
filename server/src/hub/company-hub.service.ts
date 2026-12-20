import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Pool } from 'pg';
import type { VerifiedEntraIdentity } from '../auth/entra-token-verifier';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';

@Injectable()
export class CompanyHubService {
  constructor(
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  async execute(
    identity: VerifiedEntraIdentity,
    statement: string,
    values: unknown[] = [],
  ): Promise<unknown> {
    if (!this.pool)
      throw new HttpException('Company access is unavailable.', 503);
    const client = await this.pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE ecogrand_runtime');
      await client.query(
        "SELECT set_config('crm.identity_issuer',$1,true),set_config('crm.identity_subject',$2,true)",
        [identity.issuer, identity.subject],
      );
      const result = await client.query<{ result: unknown }>(statement, values);
      await client.query('COMMIT');
      return result.rows[0]?.result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
      const code = (error as { code?: string }).code;
      if (code === '42501') throw new ForbiddenException();
      if (code === '22023') throw new BadRequestException('Unknown company.');
      if (code === '23505')
        throw new ConflictException('The access record has changed.');
      if (
        code === 'P0001' &&
        (error as Error).message === 'request_rate_limit'
      ) {
        throw new HttpException(
          'Access request limit reached. Try again later.',
          429,
        );
      }
      throw error;
    } finally {
      client.release(discard);
    }
  }
}

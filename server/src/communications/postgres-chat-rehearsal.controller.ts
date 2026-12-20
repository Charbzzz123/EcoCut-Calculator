import {
  Body,
  Controller,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import {
  advanceChatCheckpoint,
  applyChatEvent,
  reserveChatRequest,
} from './postgres-chat-writes';

// Installed only by the synthetic rehearsal module when its pool is configured.
@Controller('communications/postgres/companies/:companyId/chat-rehearsal')
export class PostgresChatRehearsalController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Post('events')
  async event(
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-webhook-signature') signature: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    // This fixture key is deliberately confined to the disposable rehearsal.
    const secret = process.env.ECOGRAND_SYNTHETIC_CHAT_SIGNING_KEY;
    if (!secret || process.env.ECOGRAND_SYNTHETIC_CHAT_COMPANY !== companyId) {
      throw new ServiceUnavailableException();
    }
    return applyChatEvent(
      this.pool,
      { ...identity, companyId },
      body,
      signature,
      secret,
    );
  }

  @Post('checkpoint')
  async checkpoint(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: { key: string; value: string },
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    return advanceChatCheckpoint(
      this.pool,
      { ...identity, companyId },
      body?.key,
      body?.value,
    );
  }

  @Post('reserve')
  async reserve(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    return reserveChatRequest(
      this.pool,
      { ...identity, companyId },
      new Date().toISOString().slice(0, 7),
      2,
    );
  }
}

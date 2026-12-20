import { CompanyOwnerApi } from '../security/api-access';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import { withOwnerCompanyTransaction } from '../postgres/company-transaction';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';
import { parseUtcMonthQuery } from '../postgres/utc-month-query';
import {
  linkPostgresChatClient,
  parseChatClientLink,
  parseChatLinkRevision,
  readPostgresChatClientLink,
  unlinkPostgresChatClient,
} from './postgres-chat-client-links';
import {
  markPostgresChatRead,
  parseChatIdentifier,
  parseReadThroughMessage,
} from './postgres-chat-read-markers';
import {
  listPostgresChatConversations,
  listPostgresChatMessages,
  listPostgresUnlinkedChats,
  parseChatPage,
} from './postgres-chat-reads';

@CompanyOwnerApi()
@Controller('communications/postgres/companies/:companyId/chats')
export class PostgresCommunicationsController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Get('usage')
  @Header('Cache-Control', 'no-store')
  async usage(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('month') rawMonth: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    const monthKey = parseUtcMonthQuery(rawMonth);

    return withOwnerCompanyTransaction(
      this.pool,
      { ...identity, companyId },
      'read',
      async (db) => {
        const { rows } = await db.query<{
          requests: number;
          successes: number;
          failures: number;
          rateLimited: number;
        }>(
          `SELECT payload->'requests' AS requests,
                  payload->'successes' AS successes,
                  payload->'failures' AS failures,
                  payload->'rate_limited' AS "rateLimited"
           FROM crm_communications.current_chat_records
           WHERE company_id = $1 AND kind = 'monthly_usage' AND legacy_key = $2`,
          [companyId, monthKey],
        );
        return { monthKey, usage: rows[0] ?? null };
      },
    );
  }

  @Get('conversations')
  @Header('Cache-Control', 'no-store')
  async listConversations(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('limit') limit: unknown,
    @Query('offset') offset: unknown,
    @Query('query') query: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    return listPostgresChatConversations(
      this.pool,
      { ...identity, companyId },
      parseChatPage(limit, offset, query),
    );
  }

  @Get('conversations/unlinked')
  @Header('Cache-Control', 'no-store')
  async listUnlinked(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Query('limit') limit: unknown,
    @Query('offset') offset: unknown,
    @Query('query') query: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    return listPostgresUnlinkedChats(
      this.pool,
      { ...identity, companyId },
      parseChatPage(limit, offset, query),
    );
  }

  @Get('conversations/:conversationId/client-link')
  async getClientLink(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('conversationId') conversationId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    const link = await readPostgresChatClientLink(
      this.pool,
      { ...identity, companyId },
      parseChatIdentifier(conversationId),
    );
    response.setHeader('Cache-Control', 'no-store');
    if (link.revision) response.setHeader('ETag', `"${link.revision}"`);
    return link;
  }

  @Delete('conversations/:conversationId/client-link')
  @HttpCode(204)
  async unlinkClient(
    @Headers('authorization') authorization: string | undefined,
    @Headers('if-match') revision: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('conversationId') conversationId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    await unlinkPostgresChatClient(
      this.pool,
      { ...identity, companyId },
      parseChatIdentifier(conversationId),
      parseChatLinkRevision(revision),
    );
  }

  @Put('conversations/:conversationId/client-link')
  @HttpCode(204)
  async linkClient(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('conversationId') conversationId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    await linkPostgresChatClient(
      this.pool,
      { ...identity, companyId },
      parseChatIdentifier(conversationId),
      parseChatClientLink(body),
    );
  }

  @Put('conversations/:conversationId/read')
  @HttpCode(204)
  async markRead(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('conversationId') conversationId: string,
    @Body() body: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    await markPostgresChatRead(
      this.pool,
      { ...identity, companyId },
      parseChatIdentifier(conversationId),
      parseReadThroughMessage(body),
    );
  }

  @Get('conversations/:conversationId/messages')
  @Header('Cache-Control', 'no-store')
  async listMessages(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('conversationId') conversationId: string,
    @Query('limit') limit: unknown,
    @Query('offset') offset: unknown,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    return listPostgresChatMessages(
      this.pool,
      { ...identity, companyId },
      conversationId,
      parseChatPage(limit, offset),
    );
  }
}

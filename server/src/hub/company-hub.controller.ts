import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { EntraTokenVerifier } from '../auth/entra-token-verifier';
import { AuthenticatedApi } from '../security/api-access';
import { CompanyHubService } from './company-hub.service';

@Controller('hub')
@AuthenticatedApi()
export class CompanyHubController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    private readonly hub: CompanyHubService,
  ) {}

  @Get('companies')
  async companies(@Headers('authorization') auth?: string) {
    return this.hub.execute(
      await this.verifier.verifyAuthorization(auth),
      'SELECT crm_access.workspace_list() AS result',
    );
  }
  @Post('companies/:companyId/request')
  async request(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
  ) {
    await this.hub.execute(
      await this.verifier.verifyAuthorization(auth),
      'SELECT crm_access.workspace_request($1)',
      [companyId],
    );
    return { requested: true };
  }
  @Get('administration')
  async administration(@Headers('authorization') auth?: string) {
    return this.hub.execute(
      await this.verifier.verifyAuthorization(auth),
      'SELECT crm_access.workspace_admin_list() AS result',
    );
  }
  @Post('requests/:requestId/review')
  async review(
    @Headers('authorization') auth: string | undefined,
    @Param('requestId', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    if (
      !body ||
      typeof body !== 'object' ||
      !('approve' in body) ||
      typeof body.approve !== 'boolean' ||
      Object.keys(body).length !== 1
    )
      throw new BadRequestException('Specify an approval decision.');
    await this.hub.execute(
      await this.verifier.verifyAuthorization(auth),
      'SELECT crm_access.workspace_review($1,$2)',
      [id, body.approve],
    );
    return { reviewed: true };
  }
  @Post('companies/:companyId/members/:userId/revoke')
  async revoke(
    @Headers('authorization') auth: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    await this.hub.execute(
      await this.verifier.verifyAuthorization(auth),
      'SELECT crm_access.workspace_revoke($1,$2)',
      [companyId, userId],
    );
    return { revoked: true };
  }
}

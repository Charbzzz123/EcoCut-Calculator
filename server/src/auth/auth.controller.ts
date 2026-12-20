import { PublicApi } from '../security/api-access';
import { Controller, Get, Headers } from '@nestjs/common';
import { EntraTokenVerifier } from './entra-token-verifier.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly verifier: EntraTokenVerifier) {}

  @Get('proof')
  @PublicApi()
  async verifySignIn(@Headers('authorization') authorization?: string) {
    await this.verifier.verifyAuthorization(authorization);
    return { verified: true as const };
  }
}

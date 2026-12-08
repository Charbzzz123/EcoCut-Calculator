import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { EntraTokenVerifier } from './entra-token-verifier.js';

@Module({
  controllers: [AuthController],
  providers: [EntraTokenVerifier],
  exports: [EntraTokenVerifier],
})
export class AuthModule {}

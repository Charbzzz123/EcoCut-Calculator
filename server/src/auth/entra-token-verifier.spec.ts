import { UnauthorizedException } from '@nestjs/common';
import type { JWTVerifyGetKey, JWTVerifyOptions } from 'jose';
import type { JwtVerifier } from './entra-token-verifier';
import { extractBearerToken, verifyAccessToken } from './entra-token-verifier';

const issuer =
  'https://11111111-2222-4333-8444-555555555555.ciamlogin.com/11111111-2222-4333-8444-555555555555/v2.0';
const audience = 'api://00000000-1111-4222-8333-444444444444';
const metadata = {
  issuer,
  jwks_uri: 'https://11111111-2222-4333-8444-555555555555.ciamlogin.com/keys',
};
const keyResolver = jest.fn() as unknown as JWTVerifyGetKey;

describe('Entra access-token validation', () => {
  function issueToken(
    claims: Record<string, unknown> = { scp: 'access_as_user' },
  ) {
    const encode = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    return `${encode({ alg: 'RS256' })}.${encode(claims)}.signature`;
  }

  function createVerifier(): jest.MockedFunction<JwtVerifier> {
    const verifier: JwtVerifier = (
      token: string,
      _key: JWTVerifyGetKey,
      options: JWTVerifyOptions,
    ) =>
      Promise.resolve().then(() => {
        const payload = JSON.parse(
          Buffer.from(token.split('.')[1], 'base64url').toString(),
        ) as Record<string, unknown>;
        if (
          payload.iss !== options.issuer ||
          payload.aud !== options.audience ||
          typeof payload.exp !== 'number' ||
          payload.exp <= Math.floor(Date.now() / 1000)
        ) {
          throw new Error('Invalid token claims');
        }
        return {
          payload: payload,
          protectedHeader: { alg: 'RS256' },
        };
      });
    return jest.fn(verifier);
  }

  it('requires JOSE verification to pin issuer, audience, algorithm and expiry', async () => {
    const jwtVerify = createVerifier();
    const identity = await verifyAccessToken(
      issueToken({
        iss: issuer,
        aud: audience,
        sub: 'synthetic-user',
        exp: Math.floor(Date.now() / 1000) + 120,
        scp: 'access_as_user',
      }),
      metadata,
      audience,
      keyResolver,
      jwtVerify,
    );

    expect(identity).toEqual({ issuer, subject: 'synthetic-user' });
    expect(jwtVerify).toHaveBeenCalledWith(
      expect.any(String),
      keyResolver,
      expect.objectContaining({
        issuer,
        audience,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'sub'],
        clockTolerance: 5,
      }),
    );
  });

  it.each([
    ['wrong issuer', { iss: 'https://other.ciamlogin.com/tenant/v2.0' }],
    ['wrong audience', { aud: 'api://another-api' }],
    ['expired token', { exp: Math.floor(Date.now() / 1000) - 10 }],
  ])('rejects a token with %s', async (_case, overrides) => {
    const jwtVerify = createVerifier();
    await expect(
      verifyAccessToken(
        issueToken({
          iss: issuer,
          aud: audience,
          sub: 'synthetic-user',
          exp: Math.floor(Date.now() / 1000) + 120,
          scp: 'access_as_user',
          ...overrides,
        }),
        metadata,
        audience,
        keyResolver,
        jwtVerify,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects tokens without the delegated API scope or subject', async () => {
    for (const claims of [
      { scp: 'openid profile' },
      { scp: 'access_as_user', sub: '  ' },
    ]) {
      const jwtVerify = createVerifier();
      await expect(
        verifyAccessToken(
          issueToken({
            iss: issuer,
            aud: audience,
            sub: 'synthetic-user',
            exp: Math.floor(Date.now() / 1000) + 120,
            ...claims,
          }),
          metadata,
          audience,
          keyResolver,
          jwtVerify,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }
  });

  it('rejects malformed and missing bearer headers', () => {
    expect(() => extractBearerToken(undefined)).toThrow(UnauthorizedException);
    expect(() => extractBearerToken('Basic abc')).toThrow(
      UnauthorizedException,
    );
    expect(() => extractBearerToken('Bearer not-a-jwt')).toThrow(
      UnauthorizedException,
    );
    expect(extractBearerToken('Bearer a.b.c')).toBe('a.b.c');
  });
});

import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { JWTVerifyGetKey, JWTPayload } from 'jose';

type JoseModule = typeof import('jose');
export type JwtVerifier = typeof import('jose').jwtVerify;
// Keep the native import intact: Nest emits CommonJS, while jose v6 is ESM-only.
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const loadJose = new Function(
  'return import("jose")',
) as () => Promise<JoseModule>;

interface OidcMetadata {
  issuer: string;
  jwks_uri: string;
}

export interface VerifiedEntraIdentity {
  issuer: string;
  subject: string;
}

export function extractBearerToken(header: string | undefined): string {
  const match =
    /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
      header?.trim() ?? '',
    );
  if (!match)
    throw new UnauthorizedException('A bearer access token is required.');
  return match[1];
}

export async function verifyAccessToken(
  token: string,
  metadata: OidcMetadata,
  audience: string,
  keyResolver: JWTVerifyGetKey,
  verifyJwt?: JwtVerifier,
): Promise<VerifiedEntraIdentity> {
  let payload: JWTPayload;
  try {
    const jwtVerify = verifyJwt ?? (await loadJose()).jwtVerify;
    ({ payload } = await jwtVerify(token, keyResolver, {
      issuer: metadata.issuer,
      audience,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'sub'],
      clockTolerance: 5,
    }));
  } catch {
    throw new UnauthorizedException('The access token is invalid or expired.');
  }

  const scopes =
    typeof payload.scp === 'string' ? payload.scp.split(/\s+/) : [];
  if (
    typeof payload.sub !== 'string' ||
    !payload.sub.trim() ||
    !scopes.includes('access_as_user')
  ) {
    throw new UnauthorizedException(
      'The access token does not grant the required API scope.',
    );
  }

  return { issuer: metadata.issuer, subject: payload.sub };
}

export class EntraTokenVerifier {
  private discoveryUrl?: string;
  private discovery?: Promise<OidcMetadata>;
  private keyResolver?: JWTVerifyGetKey;
  private keyUrl?: string;

  async verifyAuthorization(
    header: string | undefined,
  ): Promise<VerifiedEntraIdentity> {
    const token = extractBearerToken(header);
    const audience = process.env.ENTRA_API_AUDIENCE?.trim();
    if (!audience) {
      throw new ServiceUnavailableException(
        'Entra API verification is not configured.',
      );
    }
    const metadata = await this.getMetadata();
    const keyResolver = await this.getKeyResolver(metadata.jwks_uri);
    return verifyAccessToken(token, metadata, audience, keyResolver);
  }

  private async getMetadata(): Promise<OidcMetadata> {
    const configuredUrl = process.env.ENTRA_OPENID_CONFIGURATION_URL?.trim();
    if (!configuredUrl) {
      throw new ServiceUnavailableException(
        'Entra API verification is not configured.',
      );
    }

    const parsedUrl = this.requireTrustedCiamUrl(configuredUrl);
    if (this.discoveryUrl !== configuredUrl || !this.discovery) {
      this.discoveryUrl = configuredUrl;
      this.keyResolver = undefined;
      this.keyUrl = undefined;
      this.discovery = this.loadMetadata(parsedUrl);
    }
    return this.discovery;
  }

  private async loadMetadata(url: URL): Promise<OidcMetadata> {
    let response: Response;
    try {
      response = await fetch(url, {
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
    } catch {
      throw new ServiceUnavailableException(
        'Entra discovery is temporarily unavailable.',
      );
    }
    if (!response.ok) {
      throw new ServiceUnavailableException(
        'Entra discovery is temporarily unavailable.',
      );
    }

    let metadata: Partial<OidcMetadata>;
    try {
      metadata = (await response.json()) as Partial<OidcMetadata>;
    } catch {
      throw new ServiceUnavailableException(
        'Entra discovery returned invalid metadata.',
      );
    }

    if (
      typeof metadata.issuer !== 'string' ||
      typeof metadata.jwks_uri !== 'string'
    ) {
      throw new ServiceUnavailableException(
        'Entra discovery returned invalid metadata.',
      );
    }
    this.requireTrustedCiamUrl(metadata.issuer);
    this.requireTrustedCiamUrl(metadata.jwks_uri);
    return { issuer: metadata.issuer, jwks_uri: metadata.jwks_uri };
  }

  private async getKeyResolver(jwksUri: string): Promise<JWTVerifyGetKey> {
    if (this.keyUrl !== jwksUri || !this.keyResolver) {
      const { createRemoteJWKSet } = await loadJose();
      this.keyUrl = jwksUri;
      this.keyResolver = createRemoteJWKSet(new URL(jwksUri), {
        cacheMaxAge: 5 * 60 * 1000,
        timeoutDuration: 5000,
      });
    }
    return this.keyResolver;
  }

  private requireTrustedCiamUrl(value: string): URL {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new ServiceUnavailableException('Entra metadata URL is invalid.');
    }
    if (
      url.protocol !== 'https:' ||
      !url.hostname.toLowerCase().endsWith('.ciamlogin.com') ||
      url.username ||
      url.password ||
      url.port
    ) {
      throw new ServiceUnavailableException(
        'Entra metadata URL is not trusted.',
      );
    }
    return url;
  }
}

# Company API authorization

PROD-3C introduces a separate deployed API module. The `start:prod` entry point selects it and sets `NODE_ENV=production`. The standard bootstrap also selects it when that environment is set. Local development keeps the SQLite workflows and synthetic rehearsals. The deployed module registers company-scoped PostgreSQL controllers and excludes legacy SQLite routes and synthetic chat endpoints.

## Request boundary

The global guard denies unclassified routes in deployed mode. Explicit public routes expose the health greeting and the token proof endpoint, which verifies its bearer token. Company routes verify the Entra access token and use its issuer and subject with the company UUID from the route. Role and company headers are ignored. The guard checks an active owner membership through PostgreSQL. Each data transaction checks membership again and uses transaction-local identity and company settings under `ecogrand_runtime`. Read and write transactions release or discard connections safely on failure. The current scoped workflows require owner membership. Employee access needs a separately defined permission policy.

Calendar provider reads and cancellation operations are disabled in deployed mode. Legacy dispatch, provider webhooks, synthetic chat writes and background delivery are unavailable in the deployed module. Enabling providers requires separate verification and authorization. Local rehearsal endpoints remain available for isolated tests.

## Deployment configuration

Production startup requires `ENTRA_API_AUDIENCE`, `ENTRA_OPENID_CONFIGURATION_URL` and `ECOGRAND_DATABASE_URL`. Use a trusted Entra CIAM discovery URL and the API audience. The verifier requires an RS256 access token with the expected issuer, audience and `access_as_user` scope. PostgreSQL uses certificate-verified TLS. The database URL must have no query parameters. Provision a dedicated login with membership in `ecogrand_runtime` only, without ownership, administration or row-security bypass. Startup checks login privileges before exposing the pool. Never supply synthetic environment settings in production.

## Evidence and limits

The disposable PostgreSQL restore rehearsal boots the deployed module with a signed synthetic identity verifier and a single-connection runtime pool. It checks missing tokens, cross-company access, spoofed headers, revocation and restored access, unavailable legacy and rehearsal routes, and disabled calendar access. Existing scoped transaction tests cover writes and rollback. Unit tests cover configuration, guard decisions and failed rollback. No live Entra sign-in, hosted TLS connection, production data or provider delivery is exercised.

The frontend still targets local workflows. The company hub and company-aware UI remain under PROD-3D. Final two-company isolation and browser switching remain under PROD-3E. Release and live identity verification remain separate gates.

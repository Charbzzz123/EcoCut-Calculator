# Entra External ID test tenant setup

Use this runbook for PROD-3A only. The non-production External ID tenant, two app registrations, delegated API scope, test user flow, and synthetic account already exist. The repository proof validates sign-in only; it does not enable CRM access or authorize any company membership. Use synthetic accounts and data. Do not use client information, production credentials, or real employee accounts.

## Before starting

- Keep the existing dedicated non-production External ID tenant. Do not create another tenant. Confirm the tenant's current pricing and billing before enabling any additional feature.
- Use Microsoft-hosted sign-in. External ID authenticator-app TOTP is supported there; Microsoft documents that TOTP is not supported through Native Authentication API or Bring Your Own UX. TOTP rollout is new in late 2026, so confirm it is available in this tenant.
- Do not enable SMS MFA or SMS password reset. Microsoft lists external-tenant SMS as an additional-cost add-on. Before enabling any other billable feature, inspect current pricing and billing for this tenant.
- Account privacy/provider review (PROD-2) is still required before using real personal or customer data. It does not block this synthetic sign-in proof.

## Local sign-in proof

1. Copy the public local configuration template from the repository root:

   ```powershell
   Copy-Item server/entra-proof.env.example server/entra-proof.env
   ```

   The file is ignored by Git. It contains public app/tenant identifiers only; never add passwords, tokens, or client secrets.

2. Build and start the API from the repository root:

   ```powershell
   npm.cmd run build --prefix server
   node --env-file=server/entra-proof.env server/dist/main.js
   ```

3. In a second terminal, start Angular with `npm.cmd start` and open `http://localhost:4200/auth/test`. Select **Sign in with Entra**. The app requests the `access_as_user` API scope using MSAL authorization code with PKCE, then calls `GET /api/auth/proof` with the access token.
4. Confirm the page says **API verified your sign-in**, then sign out. The API checks the token signature, exact issuer from OIDC discovery, API audience, expiry, subject, and delegated scope. Missing, malformed, expired, wrong-issuer, and wrong-audience tokens are rejected by validation tests.
5. If TOTP has not been tested, review the currently supported methods in the tenant and confirm the billing view first. Keep SMS disabled. A successful password login does not prove the TOTP acceptance criterion.

The proof endpoint returns only a success flag; it does not open business records, create a CRM account, or grant a company membership. Other API endpoints remain development-only and unprotected. Production API startup is blocked until PROD-3C and company isolation are complete.

## Stop conditions

Keep PROD-3A in progress if TOTP is unavailable or untested, portal billing is unclear or shows a charge you did not approve, or token issuer/audience/signature cannot be validated. Record the specific issue in [the work tracker](../work-tracker.md#prod-3-company-identity-and-access-order); do not work around it by weakening token validation or enabling SMS.

## Microsoft references

- [Create an External ID tenant](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-create-external-tenant-portal)
- [Register an application](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-register-ciam-app)
- [Create an email/password sign-up and sign-in flow](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-user-flow-sign-up-sign-in-customers)
- [External ID MFA methods and approach support](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-multifactor-authentication-customers)
- [External ID pricing](https://azure.microsoft.com/en-us/pricing/details/microsoft-entra-external-id/)
- [Test a user flow and request an API scope with PKCE](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-test-user-flows)
- [OAuth authorization code flow with PKCE](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)

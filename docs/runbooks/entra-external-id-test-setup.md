# Entra External ID test tenant setup

Use this runbook for PROD-3A only. It creates a non-production identity test setup; it does not enable CRM access or authorize any company membership. Use synthetic accounts and data. Do not use client information, production credentials, or real employee accounts.

## Before starting

- Create a dedicated Microsoft Entra External ID tenant for testing. Microsoft currently offers a first-time 30-day trial without an Azure subscription; confirm the terms shown in your tenant before continuing. If choosing a tenant region, choose deliberately because the region cannot be changed later.
- Use Microsoft-hosted sign-in. External ID authenticator-app TOTP is supported there; Microsoft documents that TOTP is not supported through Native Authentication API or Bring Your Own UX. TOTP rollout is new in late 2026, so confirm it is available in this tenant.
- Do not enable SMS MFA or SMS password reset. Microsoft lists external-tenant SMS as an additional-cost add-on. Before enabling any other billable feature, inspect current pricing and billing for this tenant.
- Account privacy/provider review (PROD-2) is still required before using real personal or customer data. It does not block this synthetic sign-in proof.

## Setup sequence

1. In the [Microsoft Entra admin center](https://entra.microsoft.com/), create an **External** tenant. If this is your first external tenant, the portal may offer a 30-day trial without a subscription. Record the tenant ID, primary domain, and selected region in the approved local environment configuration; these are identifiers, not secrets.
2. Switch into that external tenant. Create separate app registrations for the Angular single-page app and NestJS API. Register only the local development redirect URI actually used by Angular. Do not create a client secret for the SPA.
3. On the API registration, expose a delegated scope for the CRM API. Grant the SPA only that scope. Record the SPA client ID, API client ID/application URI, tenant ID, authority/issuer, scope, redirect URI, and logout URI in local environment configuration. Never commit credentials or secret values.
4. Configure the hosted sign-up/sign-in flow with **email and password**. Associate the SPA registration with that flow. Use a separate synthetic test identity, not the tenant administrator's email.
5. Configure MFA using the current External ID guidance. Enable authenticator-app TOTP only if it is available for this hosted flow. Leave SMS disabled. Check current tenant pricing/billing before enabling a feature; stop if the portal indicates a paid add-on or unclear charge.
6. Run the hosted flow with the synthetic identity. Confirm sign-up, sign-in, TOTP enrollment/challenge, sign-out, and failure/recovery behavior. Account creation in Entra must not create an EcoCut/EcoAir company membership.
7. Complete the local Angular/NestJS proof: Angular uses authorization code with PKCE and requests an API access token for the exposed scope. NestJS accepts only the API audience and validates signature, issuer, expiry, and subject using the tenant's OIDC metadata and published signing keys. Reject missing, malformed, expired, wrong-issuer, and wrong-audience tokens. Verify logout clears the application session.
8. Record only non-secret configuration and test evidence. Confirm SMS stayed disabled and inspect the tenant pricing/billing view. Keep the CRM inaccessible to the test user until membership authorization and company isolation are implemented and pass PROD-3E.

## Stop conditions

Stop and keep PROD-3A blocked if the tenant cannot be created, TOTP is unavailable in the supported hosted flow, portal billing is unclear or shows a charge you did not approve, or token issuer/audience/signature cannot be validated. Record the specific issue in [the work tracker](../work-tracker.md#prod-3-company-identity-and-access-order); do not work around it by weakening token validation or enabling SMS.

## Microsoft references

- [Create an External ID tenant](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-create-external-tenant-portal)
- [Register an application](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-register-ciam-app)
- [Create an email/password sign-up and sign-in flow](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-user-flow-sign-up-sign-in-customers)
- [External ID MFA methods and approach support](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-multifactor-authentication-customers)
- [External ID pricing](https://azure.microsoft.com/en-us/pricing/details/microsoft-entra-external-id/)
- [Test a user flow and request an API scope with PKCE](https://learn.microsoft.com/en-us/entra/external-id/customers/how-to-test-user-flows)
- [OAuth authorization code flow with PKCE](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)

# 0003 — Microsoft Entra External ID

Status: selected for the CRM; non-production tenant configured, API integration in progress, 2026-12-08.

## Need

People use one account to access one or more company workspaces. The CRM, not the identity provider, owns company membership and permissions. An EcoAir-only member must not gain access to EcoCut by changing a URL, request header, search, export, linked record, or job. Login is not complete until the API and PostgreSQL both deny access by default.

## Decision

Use a dedicated Microsoft Entra External ID tenant for CRM users. Use email and password with authenticator-app TOTP. The Angular app will use Microsoft's supported MSAL browser integration and the hosted OpenID Connect authorization-code flow with PKCE. The NestJS API will accept only access tokens meant for its registered API audience and verify issuer, audience, signature, expiry, and subject from Entra's OIDC metadata and signing keys. Do not put a client secret in Angular.

The CRM stores the stable identity key `(issuer, subject)`. It does not use email, Entra roles, token company claims, or UI state to decide which business data a user can access. PostgreSQL remains the source of truth for company memberships and permissions. This keeps the company-security model separate from the identity provider and leaves a standard OIDC seam if the provider ever changes.

Microsoft lists the core offer as free for the first 50,000 monthly active users, and documents authenticator-app TOTP for external users. SMS verification is an add-on and will stay disabled. Confirm the exact current tenant configuration and billable features before enabling production accounts. [External ID pricing](https://azure.microsoft.com/en-us/pricing/details/microsoft-entra-external-id/) · [External ID FAQ](https://learn.microsoft.com/en-us/entra/external-id/customers/faq-customers) · [External ID MFA methods](https://learn.microsoft.com/en-us/entra/external-id/customers/concept-multifactor-authentication-customers) · [Entra MFA licensing](https://learn.microsoft.com/en-us/entra/identity/authentication/concept-mfa-licensing)

An identity-provider account is not a company membership. An authenticated user receives no company data until Charbel grants an active CRM membership. Start the pilot with owner-created accounts; design and rate-limit the future access-request flow before enabling general self-registration.

## Considered alternative: Firebase Authentication

Firebase is a credible alternative and fits the existing Google integrations. Its pricing lists 50,000 monthly active users at no cost for Authentication with Identity Platform; TOTP requires that upgrade, and phone/SMS verification is billed. The team would need to validate the required Google Cloud billing setup and billing alerts. [Firebase pricing](https://firebase.google.com/pricing/) · [Identity Platform pricing](https://cloud.google.com/identity-platform/pricing) · [TOTP MFA requirements](https://firebase.google.com/docs/auth/web/totp-mfa)

## Recommended security boundary

- Do not authorize from email, UI state, token-supplied company lists, or `x-operator-role`.
- Resolve every requested company against the user's current CRM membership. Deny missing, disabled, or revoked memberships on every protected request.
- Carry the authorized company context in the same PostgreSQL transaction as the query. Apply row-level security with a runtime DB role that cannot bypass it; use a separate migration role.
- Use company-aware foreign keys and uniqueness constraints so records cannot link across companies.
- On company switch, clear old views, caches, and in-flight requests before showing the new workspace.
- Keep the local SQLite app usable during development only behind an explicit development mode. Do not treat a demo identity header as a production login.

## Delivery order

The [work tracker](../work-tracker.md#prod-3-company-identity-and-access-order) owns the task list, dependencies, and acceptance checks. The order is: prove Entra login, create the company/membership schema and RLS foundation, port the four stores with explicit company mapping, enforce identity and membership on every business-data path, then add workspace/access UX and prove isolation. Login proof and schema work do not enable real-data access by themselves.

## Remaining setup gates

- Create a non-production External ID tenant and verify the hosted sign-in flow, API access-token audience, issuer, and signing-key discovery end to end.
- Verify password plus authenticator TOTP for the intended users and confirm the billing page shows no paid add-on or SMS usage. The free tier is a published allowance, not a guarantee against configuration-based charges.
- Build and test the identity proof before adding company data. The pilot starts with owner-created accounts; Charbel grants and revokes app memberships.
- Do not protect only some business endpoints and call the app secure. Production access stays blocked until API authorization and database row security are both complete.

If the setup or cost gates fail, pause and compare Firebase against the same acceptance checks before changing this decision. Do not create production accounts or send invitations during tenant validation.

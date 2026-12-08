# CRM production architecture

Target agreed 2026-12-03; identity provider selected 2026-12-06. Deployment, performance and recovery are pending. See the [current system](current-state.md), [product scope](../product-brief.md), [hosting decision](../decisions/0002-cloud-run-neon.md), [identity decision](../decisions/0003-microsoft-entra-external-id.md) and [ordered tasks](../work-tracker.md#production-readiness--next-work-in-order).

```mermaid
flowchart LR
  Operator[Owner or employee] --> Edge[CRM HTTPS endpoint]
  Edge --> App[Cloud Run: Angular build and NestJS API]
  App <--> Identity[Microsoft Entra External ID\nOIDC / MSAL]
  App --> Guard[Session, company membership and role]
  Guard --> DB[(One Neon PostgreSQL project per environment)]
  Job[Scheduled jobs and authenticated webhooks] --> App
  App --> Providers[Company Calendar, Places and read-only Quo]
  DB --> Recovery[Point-in-time recovery and separate encrypted exports]
```

## Login and company isolation

- Microsoft Entra External ID is selected and a non-production test tenant is configured. The development-only `/auth/test` page uses MSAL authorization code with PKCE and checks a delegated API access token against Entra OIDC metadata and signing keys. This proves identity only; it does not protect business endpoints or grant company access. NestJS production startup stays blocked until identity, membership, and row-level company scope protect every private route. Never put a client secret in Angular.
- Link each verified `(issuer, subject)` identity to a CRM user and one or more explicit company memberships, each with its own role. Email is profile data, not an identity key or access grant. Start with owner-created accounts; Charbel grants and revokes memberships. Add a controlled access-request flow later.
- Require authenticator-app MFA for privileged users after verifying it in the tenant. Keep SMS authentication disabled. Confirm current billing settings and usage before enabling production accounts.
- For each private request, NestJS validates the session and current membership for the requested company. Company IDs from routes and role headers are untrusted. Revoked membership must stop access on the next protected request. The company switcher lists permitted companies and clears old views, cache and in-flight results on switch.
- PostgreSQL stores a company ID on business records. Apply default-deny row policies to company data and carry authorized context inside the same database transaction as each query. The runtime role has neither table ownership nor row-policy bypass. Use a separate migration role. Company-aware foreign keys and uniqueness rules prevent cross-company links and collisions. Test using the real runtime role and reused pooled connections. [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
- Company roles control company operations, but only Charbel grants or revokes user memberships across companies. Platform access to the database and cloud console is separate, restricted and audited. Jobs, exports, webhooks and provider credentials use explicit company scope. Resolve incoming callbacks to a verified company configuration before ingesting them. Keep audit records for access changes, exports and significant writes, with restricted access and without secrets or raw message text.

## Storage and migration

The [PostgreSQL migration plan](postgresql-migration-plan.md) defines the table mapping, import checks and cutover evidence for the four SQLite stores.

- Move the four SQLite stores into PostgreSQL. Normalize memberships, clients, opportunities, jobs, assignments, hours, conversation links, address usage and provider state. Cross-company relationships are prohibited. Keep legacy identifiers and provider references for reconciliation.
- Replace process-local copies of mutable business state with database reads and transactional updates. Paginate large lists. Update the affected rows only. Make starting and finishing jobs atomic across crew, hours and linked job data. Use durable records and idempotent retries for work involving providers. A restart or replica change must preserve pending work.
- Import offline snapshots made by the existing backup tooling. Require explicit source-to-company mapping, fail on unknown ownership or broken references, and prove reruns avoid duplicates. Compare counts, totals and links per company. Dry-run on fictional data, then rehearse with an authorized copy when privacy gates pass. At cutover, pause writes, take the final backup, import, reconcile and smoke test. If reconciliation fails, keep the old system authoritative. After production writes begin, use an app rollback compatible with the schema or restore and reconcile new writes before any data rollback.

## Deployment and operations

- Build one container with the static Angular build and NestJS API. Use separate cloud projects or equivalent isolated environments, credentials, and Neon projects for staging and production. Both production companies share the same production project. CI builds once, runs checks, and promotes the immutable image through staging. Use short-lived deployment identity, a separate migration step and Secret Manager.
- Host the pilot on the Cloud Run URL. For `crm.ecocutqc.com`, validate Firebase Hosting as the HTTPS front door. Direct Cloud Run domain mapping is not available for Canadian regions. Inspect auth callback and cookie behavior, disable shared caching for private content, and validate webhooks. Keep long jobs outside the HTTP request. Price Google's global external load balancer as the fallback. Firebase Hosting is globally distributed; do not treat it as Canada-only processing. [Cloud Run custom domains](https://docs.cloud.google.com/run/docs/mapping-custom-domains) · [Firebase Cloud Run limits](https://firebase.google.com/docs/hosting/cloud-run) · [Firebase cookie behavior](https://firebase.google.com/docs/hosting/manage-cache)
- Start with request-based billing and zero minimum instances. Reuse a small TLS connection pool with database certificate verification. Cap instances and connections together. Keep processing that must finish after a response in durable jobs. Monitor cold login, DB latency, failed jobs, quota/billing, backup age, and access denials. Exclude personal and credential data from logs.
- Aim for at most five minutes of lost committed work and recovery within 24 hours for covered incidents. Measure point-in-time recovery after a bad write and a fresh restore from a separate encrypted export. Record export cadence and actual data loss for provider or account loss. If that scenario misses the target, implement additional recovery coverage or obtain a documented exception before live data.

## Release evidence

Use staging to prove both permitted and denied requests across reads, writes, search, exports, linked records, pooled connections and background jobs. Rehearse restore, DNS/TLS, deployment rollback, provider outages and receipt of duplicate webhooks. Complete the [release checklist](../release-checklist.md) with the build SHA, operator sign-off and evidence before opening real access.

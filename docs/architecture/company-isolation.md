# Company isolation rehearsal

PROD-3E checks the production API module against disposable PostgreSQL with synthetic identities and two companies. The normal application and hosted services remain outside this rehearsal.

## Checks

- Discover production controller routes and require an explicit access policy. Exercise every company-owner route without a token, with an unknown identity and with a company the owner cannot access.
- Grant the same synthetic owner access to both companies. Verify that transaction scope still restricts reads and writes, including cross-company links and searches. Check forced row security on runtime-readable company tables in both directions.
- Verify owner-only access after a role downgrade and after revocation. Reuse a single pooled connection after commits and rollbacks to check that identity, company and role settings do not leak.
- Run synthetic chat sync in each company and reject a revoked background scope. Check the company reconciliation endpoint and browser workspace switching through the production API module.
- Rehearse single-company access in both directions with clients and jobs that share a name but have different addresses and contract amounts. Check exact search results, client history, saved links, Finance, on-screen reports, and linked follow-up writes in the [browser rehearsal](../../server/scripts/verify-company-records.cjs). The logical restore comparison includes these client, job and contract records. CSV export is available on the separate development job board. The company hub's returning-customer report runs on screen.

## Run

Follow the [local PostgreSQL runbook](../runbooks/local-postgres.md) and run `.\scripts\local-postgres.ps1 Test -BrowserBooking -RehearseRestore` from the repository root. The checks live in `server/scripts/verify-company-isolation.cjs`. Browser checks use simulated sign-in and block external requests.

This evidence covers local schema, API and browser behavior. Hosted identity, deployment configuration, real provider integrations and staging isolation still require their release checks. Recheck isolation on new routes and links before a real-data pilot.

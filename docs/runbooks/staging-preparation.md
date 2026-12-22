# Staging preparation

PROD-5 remains open until an isolated staging deployment, recovery rehearsal and cost review have passed. This preparation uses repository evidence only. It creates no cloud resources.

## Current local evidence

- CI builds Angular and checks the Nest API and PostgreSQL 17 on Linux. Browser tests use synthetic identity and provider fakes.
- The production API entry point is `server/src/production-main.ts`. Its startup gate requires Entra verification and a restricted PostgreSQL login with TLS. Synthetic settings are rejected.
- The default Angular environment has Entra disabled. A staging build needs the public registration settings and a verified sign-in callback.
- The API currently listens on its own port. The development proxy strips `/api`. A staging front door must serve the Angular files and forward `/api` with that same path rewrite. Verify deep links and prevent caching API responses.
- CI does not yet publish a single immutable application image or deploy it. The local PostgreSQL rehearsal does not establish hosted recovery.

## Prepare the candidate

1. Build the frontend and server from one commit. Package the static files and API behind the same origin, with the API path rewrite above. Keep secrets and database files out of the artifact.
2. Use a separate staging cloud project and Neon project. Select regions only after measuring latency and cost. Confirm billing limits and short-lived deployment identity before provisioning.
3. Run migrations separately with a migration identity. Start the API with the restricted runtime identity, the approved Entra audience and discovery URL, and a TLS database connection. Store secrets in the environment secret manager.
4. Verify sign-in, company access and denial, deep links, representative writes, retry and restart using fictional records. Keep external delivery disabled.
5. Restore a fresh backup into an isolated database and compare company counts, totals and links. Rehearse the previous compatible application revision. Record elapsed recovery time and the last recovered write.
6. Record the artifact digest, commit, region, measured cost, test results and rollback revision in the release checklist. Stop before any production import.

## Windows and Linux comparison

Run `npm ci` at the root and in `server`, then the frontend build, server build and checks. On Windows use the [local PostgreSQL runbook](local-postgres.md) with `Test -BrowserBooking -RehearseRestore`. Linux CI runs the storage suite against PostgreSQL 17 and the browser journeys with synthetic data. Hosted startup, sign-in, restore and rollback still need separate staging evidence under PROD-5A.

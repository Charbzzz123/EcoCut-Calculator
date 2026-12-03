# 0002 — Cloud Run and Neon for the CRM

Status: selected for implementation and pilot, 2026-12-03. Production cutover follows the [release roadmap](../production-roadmap.md).

## Decision

Serve the Angular build and NestJS API from Cloud Run. Use one managed Neon PostgreSQL project in production for EcoCut and EcoAir, with a separate project for synthetic staging data. Use one company ID per business record, membership checks and PostgreSQL row security. Allow US hosting for this plan, subject to applicable privacy checks before personal data is uploaded.

Start the benchmark with Cloud Run Northern Virginia (`us-east4`) and Neon AWS Northern Virginia (`aws-us-east-1`). Compare Ohio (`aws-us-east-2`) from the same Cloud Run service using representative requests and measure warm, cold and end-to-end latency. Commit to the region before importing real data. Changing Neon regions requires a new project and a migration. [Cloud Run regions](https://docs.cloud.google.com/run/docs/locations) · [Neon regions](https://neon.com/docs/introduction/regions)

## Why this fits

Usage is seasonal and currently about 65 hours per month. Both services can suspend compute during idle periods. The earlier US$2–4/month scenario assumed a small database averaging 0.25–0.5 CU while awake and Cloud Run within its free allowance. Treat that as a usage example. Budget for staging, egress, image storage, logs, identity, backups, HTTPS front door and provider charges separately. Confirm functioning billing and measure spend after trial credits. [Cloud Run pricing](https://cloud.google.com/run/pricing) · [Neon pricing](https://neon.com/pricing)

## Alternatives and revisit triggers

An AWS Lightsail VM keeps the bill predictable but assigns database patching and recovery to the team. Azure Container Apps with managed PostgreSQL keeps the database available with a recurring compute cost. Revisit the chosen setup if cold login, provider outages, recovery coverage, data handling, or the measured bill fail the release targets.

This decision replaces the [earlier SQLite VM proposal](../history/0001-data-storage.md).

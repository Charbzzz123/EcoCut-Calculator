# 0002 — Cloud Run and Neon for the CRM

Status: selected as the candidate architecture; regions and launch remain unapproved, 2026-12-03. Production cutover follows the [release roadmap](../production-roadmap.md).

## Decision

Serve the Angular build and NestJS API from Cloud Run. Use one managed Neon PostgreSQL project in production for EcoCut and EcoAir, with a separate project for synthetic staging data. Use one company ID per business record, membership checks and PostgreSQL row security. The preference is the closest practical setup to Canada for speed; it is not a Canada-only processing commitment. Do not upload real personal data until the applicable privacy review and provider-account checks are complete.

Neon currently offers no Canadian region. Benchmark Cloud Run Montreal (`northamerica-northeast1`) and Toronto (`northamerica-northeast2`) against Neon Ohio (`aws-us-east-2`) and Virginia (`aws-us-east-1`). Measure database round trips, warm/cold login, end-to-end user journeys and total price; don't select by map distance alone. Both Canadian Cloud Run regions are Tier 2, so replace the old US-region cost example with a measured estimate. A Neon project's region is fixed; changing it later requires a new project and migration. Direct Cloud Run domain mapping is not the production route for Canadian regions; validate Firebase Hosting for `crm.ecocutqc.com` or price a global load balancer. [Cloud Run regions](https://docs.cloud.google.com/run/docs/locations) · [Neon regions](https://neon.com/docs/introduction/regions) · [Cloud Run domain mapping](https://docs.cloud.google.com/run/docs/mapping-custom-domains)

## Why this fits

Usage is seasonal and currently about 65 hours per month. Both services can suspend compute during idle periods. The earlier US$2–4/month scenario assumed a small database averaging 0.25–0.5 CU while awake and Cloud Run within a US-region free allowance. It is not a Canadian-region quote. Budget staging, egress, image storage, logs, identity, backups, HTTPS front door and provider charges separately; confirm billing and measure spend after trial credits. [Cloud Run pricing](https://cloud.google.com/run/pricing) · [Neon pricing](https://neon.com/pricing)

## Alternatives and revisit triggers

An AWS Lightsail VM keeps the bill predictable but assigns database patching and recovery to the team. Azure Container Apps with managed PostgreSQL keeps the database available with a recurring compute cost. Revisit the chosen setup if cold login, provider outages, recovery coverage, data handling, or the measured bill fail the release targets.

This decision replaces the [earlier SQLite VM proposal](../history/0001-data-storage.md).

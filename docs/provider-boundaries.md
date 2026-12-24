# Provider and privacy review

Status: repository-level technical review completed 2026-12-03. Company-specific legal review, provider account settings, signed terms, and final regions remain unverified. This document is an engineering inventory, not legal approval.

Use the [company verification sheet](provider-verification.md) to collect account evidence for EcoCut and EcoAir.

## What the current code sends

| Provider                             | Data leaving the app                                                                                                  | Current implementation and checks still needed                                                                                                                                                                                                               |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Google Places                        | Address search text and selected place/address                                                                        | Used for address suggestions. Manual entry is available. Verify project ownership, key restrictions, project-wide quota, billing alerts, and applicable Google terms.                                                                                        |
| Google Calendar                      | Customer/job title, schedule, address, notes, and optional attendee details                                           | Service-account integration creates and updates job events. Verify calendar sharing, service-account key storage/rotation, event retention/deletion, and duplicate recovery. The app reads event details back. See SEC-1 below for current logging behavior. |
| Quo                                  | Contact name, phone/email; conversation metadata and message content pulled into the app; outbound Broadcast payloads | Chats are read-only. Broadcast is the only SMS send flow and may incur message-credit charges. The Quo account's current terms, DPA, subprocessors, retention, data location, and access controls need review.                                               |
| SMTP email                           | Recipient address, subject, and message body                                                                          | Code uses a Hostinger SMTP adapter/configuration. The repository does not prove a live account is configured. Verify account owner, SMTP terms, processing, retention, sending limits, and bounce handling before enabling live mail.                        |
| Hosting, identity, database, backups | Business records and account/session data once hosted                                                                 | Target design is Cloud Run + managed identity + Neon PostgreSQL + separate encrypted exports. None of these production services or account settings has been verified as deployed.                                                                           |

The current source tree uses Hostinger SMTP settings; it does not show a Sender API integration. Provider names in source/config do not establish that an account is active or approved.

## Region and legal review

The preference is the closest practical setup to Canada for speed, not a promise that all processing stays in Canada. Cloud Run currently offers Montreal (`northamerica-northeast1`) and Toronto (`northamerica-northeast2`); both are Tier 2 regions. Neon currently lists no Canadian region. Its nearest listed choices for this deployment are Ohio (`aws-us-east-2`) and Virginia (`aws-us-east-1`). A Cloud Run Canada + Neon US pairing is therefore possible, but database latency and total price must be measured before choosing it. A Neon project's region is fixed; changing it later requires a new project and data migration. [Cloud Run regions](https://docs.cloud.google.com/run/docs/locations) · [Neon regions](https://neon.com/docs/introduction/regions)

Direct Cloud Run custom-domain mapping is not the production path for Canadian regions. Validate Firebase Hosting as the HTTPS front door for `crm.ecocutqc.com`, or price a global external Application Load Balancer. Firebase Hosting is globally distributed, so keep authenticated CRM/API responses private and disable shared caching. [Cloud Run domain mapping](https://docs.cloud.google.com/run/docs/mapping-custom-domains) · [Firebase with Cloud Run](https://firebase.google.com/docs/hosting/cloud-run) · [Cloud CDN caching](https://docs.cloud.google.com/cdn/docs/overview)

Quebec's private-sector law requires a proportionate privacy impact assessment for certain information-system acquisitions, developments, or overhauls involving personal information. It also sets conditions for communicating personal information outside Quebec, including an assessment and written agreement where applicable. This does not itself say every record must stay in Canada. Applicability must be checked for each legal company, activity, and customer location; choosing a nearby region does not replace that review. The law identifies the highest authority as responsible by default unless the role is delegated in writing. Charbel's platform-support role alone does not establish that designation for each company. [Quebec law P-39.1, ss. 3.1, 3.3 and 17](https://www.legisquebec.gouv.qc.ca/en/pdf/cs/P-39.1.pdf#page=10) · [CAI privacy officer guidance](https://www.cai.gouv.qc.ca/protection-renseignements-personnels/information-entreprises-privees/responsable-protection-renseignements-personnels-entreprise) · [CAI transfer guidance](https://www.cai.gouv.qc.ca/protection-renseignements-personnels/information-entreprises-privees/utilisation-communication-renseignements-personnels)

Google Cloud's general data-processing terms permit processing in locations where Google or subprocessors operate, subject to service-specific commitments. Neon also describes global processing and lists US entities/subprocessors in its terms. Quo's privacy policy describes US hosting and possible other-country processing. These are starting points only: review the terms and DPA attached to the actual accounts and enabled services, including subprocessors, support access, deletion, retention, incident notice, and export. [Google Cloud DPA](https://cloud.google.com/terms/data-processing-addendum) · [Neon DPA](https://neon.com/pdf/DPA.pdf) · [Neon terms](https://neon.com/platform-terms) · [Quo privacy](https://www.quo.com/privacy) · [Hostinger privacy](https://www.hostinger.com/legal/privacy-policy)

## Security findings and release gates

- **Do not use real customer data yet.** First identify the privacy-responsible person for each company, complete and retain the applicable privacy impact assessment, confirm transfer terms/agreements where required, and verify actual account configuration and data locations.
- **SEC-1 implemented:** application logs now use static operation labels, HTTP status codes, and allowlisted error codes. They do not log calendar event titles/IDs, client labels/IDs, raw address-provider bodies, or nested provider error text. Delivery audit details omit recipient names. Focused tests assert customer data and error text do not appear. Review reverse-proxy, hosting, and provider logs separately before launch.
- **SEC-2 complete:** compatible server dependency updates and a tested Nodemailer 10 upgrade reduce the production audit to zero vulnerabilities (`npm audit --omit=dev`). The full audit still reports 25 moderate development-tool advisories. They are tracked separately as SEC-3; Nest CLI 12 is a major toolchain change and must be assessed with Nest/TypeScript compatibility work rather than forced into this production fix.
- Store provider secrets only in Secret Manager in hosted environments. Rotate local/service-account credentials if they were ever committed or pasted into a ticket/chat. Restrict calendar access, Google API keys, Quo keys, SMTP credentials, backup keys, and cloud identities by purpose.
- Keep CRM data and provider settings company-scoped. Require access checks for provider callbacks, exports, backups, and background work. Do not place customer-specific responses in shared caches.
- Use synthetic data in development/staging until the above gates are satisfied. Confirm deletion and retention across the app database, provider copies, mail/bounce systems, chat mirrors, backups, and logs.

## Current cost and usage guardrails

- Google Places requests are reserved before execution and the app has a default 1,000-request monthly cap per endpoint. This app-only cap does not see usage from other apps using the Google project. Confirm the Cloud project quota and billing alert; a budget alert alone is not a hard stop. Manual address entry remains available.
- The Finance address-usage card is an estimate based on app request attempts, not invoice data. Recheck rates and actual Google billing before changing it. [Maps pricing](https://developers.google.com/maps/billing-and-pricing/pricing) · [Google cost controls](https://developers.google.com/maps/billing-and-pricing/manage-costs)
- Quo API request count is not an SMS-cost meter. Current documentation lists outbound SMS credit charges; only Broadcast can send, and delivery remains gated pending explicit launch approval. The app's request count covers this app only. Keep pacing below Quo's per-key request limit and coordinate across server replicas. [Quo pricing](https://www.quo.com/docs/mdx/pricing-support/pricing-overview) · [Quo rate limits](https://www.quo.com/docs/mdx/api-reference/rate-limits.md)
- Reconcile application counters with provider billing monthly. Set provider quotas, app caps, alerts, and named alert owners. Recheck prices and terms before launch and whenever a provider or feature changes.

## Local usage alerts

Company owners can read `GET /addresses/postgres/companies/:companyId/usage/alerts?month=YYYY-MM`. The response reports each registered Google account's app-recorded requests and configured cap per metric. Levels are normal below 75%, warning from 75%, critical from 90% and stopped at or above the cap. A missing account produces an empty list.

These levels describe app counters. Provider invoices, shared project usage and cloud billing alerts require separate verification. The reservation mechanism remains responsible for enforcing caps.

## Offline usage review

Run `node scripts/usage-review.cjs readings.json 2027-01-15T12:00:00Z` with a local JSON array of synthetic readings. The second argument is the review time in UTC. For example

```json
[
  {
    "provider": "Places",
    "observedAt": "2027-01-15T11:00:00Z",
    "resetAt": "2027-02-01T00:00:00Z",
    "used": 75,
    "allowance": 100,
    "estimatedCents": 125,
    "billedCents": null,
    "currency": "CAD",
    "hardStopVerified": false
  }
]
```

Use one reading per provider and consistent units for used and allowance. Supported names are Azure/Entra, Cloud Run, Neon, Quo and Places. Monetary amounts are integer cents in CAD, USD or EUR. Missing measurements remain unknown. Readings older than 24 hours or past their reset are treated as unavailable. Thresholds are 75% for warning and 90% for critical. Reaching an allowance does not prove a provider hard stop.

This tool reads a local file and makes no provider calls. It does not collect billing data or enforce limits. Hosted alert delivery, quota enforcement and invoice reconciliation remain separate PROD-6 checks.

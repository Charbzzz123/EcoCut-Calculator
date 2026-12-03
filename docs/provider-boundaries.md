# External provider inventory and operations

Status: initial review, 2026-10-02. EcoCut has no Canada-only storage or processing requirement. The first release may use existing providers, subject to ordinary data handling, consent, security, cost, and reliability checks. If the company later expands to the US, review the rules that apply to each workflow and customer location.

| Integration                  | Data sent by the current app                    | Launch review                                                                                                                                                                                                                 |
| ---------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Places address lookup | Address query and selected place                | Verify account, API key restrictions, monthly quota, failed lookup fallback, and actual usage cost.                                                                                                                           |
| Google Calendar              | Customer/job details, address, schedule, notes  | Verify service-account access, duplicate-event behavior, reconciliation, and scheduling fallback.                                                                                                                             |
| Quo chats and SMS            | Phone numbers, contact details, message content | Keep Chats read-only. Broadcast is the only EcoCut SMS send path. Pace API requests below Quo's 10 requests/second per-key limit and show an estimated message-credit cost before broadcast. Contact-record sync is separate. |
| Hostinger SMTP               | Recipient address, subject, message body        | Verify sender/domain setup, credentials, unsubscribe handling, bounce status, and send limits.                                                                                                                                |

This inventory records what leaves the app. It does not imply any provider is live, configured, or approved by a privacy review. Use test accounts and synthetic records for staging; document the provider account owner and terms before sending live customer data. [Google Maps](https://developers.google.com/maps/security/compliance/security-compliance), [Quo](https://www.quo.com/privacy), and [Hostinger](https://www.hostinger.com/legal/privacy-policy) publish processing and privacy information to consult during that review.

## Hosted CRM launch review (PROD-2)

Record company-specific configuration and credentials for each enabled integration. Add Cloud Run/Firebase, identity, Neon, logs and backup storage to the review. Document what personal data each sees, processing region, owner, restrictions, deletion and recovery. Verify provider terms and any applicable privacy assessment or written agreement before using real data.

Keep Quo conversations read-only. Review contact synchronization separately. Gate Broadcast delivery at the API until it has a confirmed launch scope, sender, consent controls and usage limits. If email delivery is later enabled, verify the company From and Reply-To addresses with the approved mail provider.

## Cost and reliability controls

- Record provider, endpoint or SKU, data category, account owner, monthly budget, quota, and alert owner.
- Track requests, errors, latency, throttling, and estimated unit cost per provider without logging raw client content.
- Set provider quotas and application caps; alert before the cap and show operators a clear unavailable state.
- Google address lookup now reserves each request attempt before calling Places and defaults to a 1,000-request monthly cap per endpoint. Google's published free-use cap is 10,000 requests per month for Autocomplete Requests and Place Details Essentials, but EcoCut's local counter cannot see usage by other apps on the Google project. Check the Cloud project quota and billing alerts before staging; a budget alert is not a hard stop. Manual address entry remains available and is clearly marked as not Google-verified.
- The Finance address-usage card estimates a low/high range from EcoCut's request-attempt counts and Google's published first paid-tier rates. It is not invoice data: failed requests, session pricing, tiered account usage, and other projects on the billing account can change actual charges. Rates should be rechecked against Google's [Maps Platform pricing](https://developers.google.com/maps/billing-and-pricing/pricing) before changing the estimate.
- Quo API request counts are not a monetary meter. API access is included in the Quo plan, but API-powered outbound SMS uses credits: currently $0.01 USD per segment for US/Canada destinations, with an additional destination-specific rate internationally. Only Broadcast may send SMS. [Quo API pricing](https://www.quo.com/docs/mdx/pricing-support/pricing-overview)
- Quo's current per-key limit is 10 API requests/second; EcoCut paces at 5/second. [Quo rate limits](https://www.quo.com/docs/mdx/api-reference/rate-limits.md)
- Quo monthly counters include requests made by this app only. The current request pacing is per server process; coordinate pacing before running multiple processes with the same API key.
- Reconcile the app ledger to provider billing monthly. [Google Maps quota controls](https://developers.google.com/maps/billing-and-pricing/manage-costs) limit calls, while [Google Cloud billing alert budgets](https://docs.cloud.google.com/billing/docs/how-to/budgets) do not automatically stop usage.
- Review provider terms, credentials, and data fields whenever a feature starts sending additional information.

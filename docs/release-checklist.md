# Production release checklist

Record the image digest, source commit, release date, owners and evidence links.

- [ ] PR and release CI pass for frontend, server, PostgreSQL migrations and browser journeys. Promote the image already verified in staging.
- [ ] Confirm the [release scope](product-brief.md#first-live-release-outcome), pilot accounts, authorized data handling, and provider boundaries. Review secrets and environment separation.
- [ ] Name the privacy-responsible person for each company. Complete and retain the applicable privacy impact assessment; verify provider contracts, DPA, subprocessors, data locations, and any required transfer agreement before personal data is used.
- [ ] Verify application, proxy, and provider logs exclude names, addresses, phone numbers, email, client IDs, event titles, message bodies, secrets, and raw provider response bodies. Run the safe-logging tests.
- [ ] Run the production dependency audit. Resolve high and critical advisories or record a reviewed exception before hosting customer data.
- [ ] Verify owner login, revocation and company switching. Prove cross-company access is denied on the API and with the database runtime role. Verify business workflows using fictional data first.
- [ ] Record FIN-14 evidence for the [Finance and Inventory pilot](finance-and-equipment.md#owner-pilot-acceptance-example) on desktop and mobile, including restored balances and denied company access.
- [ ] Verify Calendar, Places/manual entry, Quo read-only history and signed duplicate-safe webhooks. Prove outbound Broadcast is blocked at the API unless explicitly enabled for a separately approved release. Only use owner-controlled test destinations for separately authorized delivery checks.
- [ ] Verify DNS, HTTPS, cookies, auth callbacks and private response caching. Test cold login, quotas, alerts, backup freshness and provider outage fallback.
- [ ] Rehearse a fresh restore and application rollback. Record measured data loss and recovery time for the tested incidents. Verify the cutover backup, reconcile the migrated records by company and run a production smoke check.
- [ ] Record engineering and business sign-off. Assign a support contact and record follow-ups in the [work tracker](work-tracker.md#production-readiness--next-work-in-order).

For local backup tooling, see [SQLite backup and restore](runbooks/sqlite-backup-restore.md). For staged deployment and recovery design, see the [production architecture](architecture/production-target.md).

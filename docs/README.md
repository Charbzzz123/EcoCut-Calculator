# EcoCut documentation map

[Temporary reorganisation plan](reorganisation.md) · [Team workflow](team-workflow.md)

This page is the entry point for product, engineering, and release information. Keep each fact in one primary document and link to it elsewhere.

| Question                                                             | Primary document                                                                   | State                                                       |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| What problem are we solving, for whom, and what counts as a release? | [Product Guide](product-brief.md)                                                  | Draft; business decisions to confirm                        |
| What exists in the code today?                                       | [System Design Guide](architecture/current-state.md)                               | Evidence-based snapshot                                     |
| Why did we choose a platform or design?                              | [Decision records](decisions/README.md)                                            | Start with material, reversible decisions                   |
| Which identity provider and company-access rules are selected?       | [Entra External ID decision](decisions/0003-microsoft-entra-external-id.md)        | Test tenant configured. MFA and full enforcement remain     |
| How do I run the app and find the code?                              | [Technical guide](app-documentation.md)                                            | Local setup and code map                                    |
| How do Quo chats and webhooks operate?                               | [Quo Chats runbook](runbooks/quo-chats.md)                                         | Setup, checks, recovery                                     |
| How do I run disposable PostgreSQL storage tests?                    | [Local PostgreSQL runbook](runbooks/local-postgres.md)                             | Local synthetic database                                    |
| How do I back up and restore the local databases?                    | [SQLite backup and restore](runbooks/sqlite-backup-restore.md)                     | Verified local backup and safe restore                      |
| How do I set up a non-production Entra sign-in proof?                | [Entra External ID test setup](runbooks/entra-external-id-test-setup.md)           | PROD-3A setup; synthetic identities only                    |
| How do I verify connected app workflows and edge cases?              | [Application integration and exploratory testing](runbooks/exploratory-testing.md) | PROD-7B through PROD-7E; synthetic data and staged evidence |
| How is company isolation tested?                                     | [Company isolation rehearsal](architecture/company-isolation.md)                   | Disposable PostgreSQL and browser evidence                  |
| How will the hosted CRM work?                                        | [Production architecture](architecture/production-target.md)                       | Target design and release evidence                          |
| What must happen before a live release?                              | [Production roadmap](production-roadmap.md)                                        | Ordered gates and exit criteria                             |
| What data and cost does each external service handle?                | [Provider boundary review](provider-boundaries.md)                                 | Inventory and operational review                            |
| What is being done next?                                             | [Work tracker](work-tracker.md)                                                    | Keep this living checklist                                  |
| What should a code change include?                                   | [Engineering workflow](engineering-workflow.md)                                    | Branches, review, and CI                                    |
| What should be checked before a release?                             | [Release checklist](release-checklist.md)                                          | Current staging and sign-off checks                         |

## Existing reference material

- [Functionality catalog](app-functionality.md) contains both implemented behavior and original calculator plans. Check the route or API before treating a section as shipped.
- [Technical guide](app-documentation.md) covers local setup and code locations. The current architecture document is the source for present topology.
- [General instructions](general-instructions.md) records the older working agreement. Repository-wide agent guidance is now in [`AGENTS.md`](../AGENTS.md); reconcile the older instructions as the docs migration proceeds.
- [`server/README.md`](../server/README.md) is the short API setup guide and links here for full details.

## Maintenance rule

Update the product brief for scope changes, the architecture snapshot for deployed component or data-flow changes, an ADR for a material choice and its tradeoffs, and the work tracker for task status. A runbook records an operation that someone must be able to perform under pressure. Avoid copying the same description into several files.

## Next documentation cleanup

- Split the mixed shipped/planned functionality catalog into release requirements and feature reference pages.
- Split historical implementation detail out of the mixed functionality catalog as product scope settles.
- Reconcile remaining legacy instructions with the current team workflow when those docs are next edited.
- Move older completed tracker detail to a dated archive when the active checklist becomes hard to scan. Keep task IDs and links intact.

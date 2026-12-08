# Architecture decision records

Record one consequential decision per file. Use [the template](0000-template.md) and name files `0001-short-title.md`, `0002-short-title.md`, and so on. A proposal becomes **accepted** only after the business/technical owners agree. When a choice changes, link the replacement, move the superseded record to the history archive, fix inbound links and remove it from the active index.

| ADR                                         | Status                                         | Question                                                |
| ------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------- |
| [0002](0002-cloud-run-neon.md)              | Selected for pilot                             | Cloud Run deployment and Neon PostgreSQL                |
| [0003](0003-microsoft-entra-external-id.md) | Selected; test tenant configured, implementation in progress | Entra External ID, identity boundary, and PROD-3 slices |

[Archived decisions](../history/README.md)

Next candidates: deployment topology, identity/authorization, external-provider data boundaries, backup/RPO policy, and release strategy. Add them when the choice is concrete enough to compare options and consequences.

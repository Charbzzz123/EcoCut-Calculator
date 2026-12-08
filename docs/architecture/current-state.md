# EcoCut System Design Guide

Status: observed implementation, 2026-12-02. This describes the code in the repository, not a target deployment.

```mermaid
flowchart LR
  Operator[Operator browser] --> SPA[Angular 21 SPA]
  SPA --> API[NestJS 11 API]
  API --> Entries[(Entries SQLite)]
  API --> Employees[(Employees SQLite)]
  API --> Comms[(Communications SQLite)]
  API --> AddressUsage[(Address usage SQLite)]
  API --> Calendar[Google Calendar]
  API --> Maps[Google Places]
  API --> Quo[Quo]
  API --> SMTP[SMTP provider]
```

## Boundaries and data

- Angular routes are defined in `src/app/core/app.routes.ts`; feature code is under `src/app/features/`, and shared domain/API clients are under `src/app/shared/`. The `/finances` route shows address-provider usage from the existing `/addresses/usage` API.
- Nest starts from `server/src/main.ts`; its entries, employees, addresses, calendar, and communications modules serve the live UI.
- Four `better-sqlite3` repositories persist to separate local files in WAL mode. Entries and some other modules store JSON payloads or whole snapshots. Each store now tracks transactional schema versions in `ecocut_schema_migrations`; the stores still have no shared transaction.
- Database defaults resolve to `server/data/` based on the API package location, not the server process working directory. Explicit relative environment overrides resolve from the process working directory. Existing files from the old `server/server/data/` location can be copied with `npm run migrate:data-paths --prefix server`; the migration verifies SQLite integrity and keeps the originals as safety copies.
- The API calls Google Calendar, Google Places, Quo, and SMTP from server-side services. Configuration is supplied with environment variables; `.env.example` is only a template.
- Finance displays the app-local address request counts, monthly caps, warning levels, and an estimated cost range. The estimate uses public first-tier rates and is not the Google invoice; session billing and use by other projects on the billing account can change the real charge. The server's request cap always pauses address lookups; there is no UI switch to disable that safeguard.
- Review data transfer, credentials, quota, and failure behavior for each integration before launch. See the [provider boundary review](../provider-boundaries.md).
- The browser suite in `e2e/` uses temporary SQLite files and mocks external provider calls. It is an application-flow check, not proof of a live provider connection.

## Production constraints visible in code

1. `server/src/main.ts` blocks production startup until authentication, company authorization, and isolation are complete. The local-only `/auth/proof` endpoint validates an Entra access token, but it does not protect other API routes or grant company access. Employee endpoints still accept a client-supplied `x-operator-role` header in development; treat it as a demo role switch, not production authorization.
2. SQLite files need persistent storage, a single-writer deployment plan, verified online backups, and tested restore. Ephemeral service filesystems cannot be the source of truth. Manual verified backup/restore commands are in the [SQLite runbook](../runbooks/sqlite-backup-restore.md); scheduling, encryption, retention, and an offsite destination still need hosting decisions.
3. Employee demo records are seeded only in non-production environments; an empty production employees database starts empty. Each database path can be overridden through environment variables.
4. There is no declared production deployment, global request validation policy, or centralized telemetry in this repository. A one-time SQLite path migration command is documented in the [Quo Chats runbook](../runbooks/quo-chats.md).
5. CI checks frontend, server, and browser tests, but deployment and post-deploy verification have not been automated.

## Starting a dated client job

Accepted client calendar jobs can remain without an employee assignment until dispatch. The UI picker offers accepted, dated jobs and hides jobs that are already running or completed. The operator chooses the crew in Start Next Job; the API rechecks the client job and employee availability at the actual server start time.

```mermaid
sequenceDiagram
  actor Operator
  participant UI as Start Next Job
  participant Employees as Employees API
  participant Entries as EntriesService
  participant StaffDB as Employees SQLite
  participant ClientDB as Entries SQLite
  Operator->>UI: Choose accepted dated job and available crew
  UI->>Employees: POST assignment with startImmediately
  Employees->>Employees: Validate job and crew availability
  Employees->>StaffDB: Save crew history and clock-in
  Employees->>Entries: Mark client job In progress with crew
  alt Client update succeeds
    Entries->>ClientDB: Save execution state
    Employees-->>UI: Return started crew records
  else Client update fails
    Employees->>StaffDB: Restore previous crew snapshot
    Employees-->>UI: Return error; no active assignment
  end
```

The employee and client records are held in separate SQLite stores, so this is coordinated rollback rather than a cross-database transaction. If rollback persistence itself fails, the server logs an error; this remains an operational risk until storage is consolidated or coordinated transactions are introduced.

## Quo Chats mirror and webhook flow

Chats is a read-only mirror. The same communications module also contains the Broadcast delivery routes; no chat reply/send route exists. Chat history sync calls Quo and persists conversations, messages, cursors, contacts, links, and request counts in the communications database. A Quo webhook can update the same mirror immediately.

```mermaid
flowchart TD
  Operator[Operator in Chats] --> Health[GET /communications/chats/health]
  Health --> Ready{Configured and not paused?}
  Ready -->|No| Cached[Show provider guidance and keep cached history readable]
  Ready -->|Yes| Sync[POST /communications/chats/sync]
  Sync --> Guard[Quo request guard: pace, count, optional monthly cap]
  Guard --> Allowed{Request allowed?}
  Allowed -->|No| Cached
  Allowed -->|Yes| Quo[Quo API: read conversations, messages, contacts]
  Quo -->|success| Mirror[(Communications SQLite: mirror, cursors, contacts, usage)]
  Quo -->|auth, rate limit, outage| Cached
  Mirror --> Inbox[GET conversations and messages from local mirror]
  Callback[Quo POST /communications/chats/webhooks/quo] --> Signature{Secret configured?}
  Signature -->|Yes| Verify{HMAC signature valid?}
  Signature -->|No| Event[Normalize provider event]
  Verify -->|No| Reject[Reject callback]
  Verify -->|Yes| Event
  Event --> Dedupe{Provider event ID already stored?}
  Dedupe -->|Yes| Ignore[Ignore duplicate]
  Dedupe -->|No| Mirror
  Inbox --> ReadOnly[Read-only thread; no chat-send route]
  Broadcast[Broadcast dispatch] --> Send[Only EcoCut customer SMS send path]
```

Webhook signature validation is optional until `QUO_WEBHOOK_SECRET` is configured. The provider callback route and failure behavior are implemented; configure a public HTTPS endpoint and verify the provider's signing format before relying on live delivery. The diagram follows [communications routes](../../server/src/communications/communications.controller.ts), [chat mirror service](../../server/src/communications/chats/communications-chats.service.ts), [Quo guardrails](../../server/src/communications/chats/quo-api-guardrails.service.ts), and [chat repository](../../server/src/communications/chats/communications-chats.repository.ts). The [Quo Chats runbook](../runbooks/quo-chats.md) has operator steps.

## Next architecture views

### How saving an entry works today

```mermaid
flowchart TD
  Form[Entry form] --> POST[POST /entries]
  POST --> Memory[Create ID and timestamp and update in-memory client summary]
  Memory --> Save{Did SQLite save the entries snapshot?}
  Save -->|No| Fail[Request fails before chat sync]
  Save -->|Yes| Sync{Chat service configured and contact details present?}
  Sync -->|No| Return[Return saved entry]
  Sync -->|Yes| Contact[Resolve Quo contact and reconcile local cache and link]
  Contact -->|Success| Return
  Contact -->|Exception| Log[Log warning]
  Log --> Return
```

The entries service updates its in-memory records before the persistence call. A failed save can leave memory ahead of durable storage. After a successful save, a provider failure is caught so the operator can still receive the entry. Contact sync can write a provider contact. The read-only messaging requirement concerns customer delivery, and contact sync needs its own decision.

Source paths: [entries controller](../../server/src/entries/entries.controller.ts), [entries service](../../server/src/entries/entries.service.ts), and [chat service](../../server/src/communications/chats/communications-chats.service.ts). This diagram follows source code.

Add a target container/deployment view after hosting and database decisions are accepted. Add a data-flow and trust-boundary diagram before auth and webhook hardening. Keep feature-level diagrams only where they clarify a complex workflow.

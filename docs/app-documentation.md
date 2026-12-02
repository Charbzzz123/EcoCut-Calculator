# EcoCut technical guide

This guide explains how to run the current application and where its main parts live. For the code-backed component map, data flows, and release limits, see the [System Design Guide](architecture/current-state.md). For Quo and webhook operations, see the [Quo Chats runbook](runbooks/quo-chats.md).

## What runs today

- **Web app:** Angular 21 standalone components and lazy-loaded feature routes in `src/app/`.
- **API:** NestJS 11 in `server/`; the Angular dev server proxies `/api` to `http://localhost:3000`.
- **Storage:** four local SQLite databases for entries, employees, address usage, and communications. Defaults are anchored to the server package and stored under `server/data/`, regardless of the launch working directory.
- **External services:** Google Calendar, Google Places, Quo, and SMTP. Provider credentials belong in a local `.env` file or secret store, never in source control.
- **Chats:** mirrors Quo conversations locally and is read-only. Broadcast is the only EcoCut app feature that sends customer SMS.

This is an internal development application, not a production-secured service. In particular, `x-operator-role` is a UI/API demo convention, not authentication. Do not expose the API publicly until authentication, authorization, persistent hosting, backup/restore, and deployment controls are in place.

## Local setup

Requirements: Node.js version supported by the project and npm. Install both workspaces from the repository root:

```sh
npm ci
npm ci --prefix server
```

Copy `.env.example` to `.env` and set only the integrations you need. The server loads environment variables supplied by its launch environment; if using a local `.env`, load it in the shell or use the team's existing environment setup. Keep Google credentials in a file outside Git and point `GOOGLE_CALENDAR_CREDENTIALS_PATH` to it. Quo and email credentials are not needed to run the app with providers disabled.

Run the API and web app in separate terminals:

```sh
npm run server
npm start
```

The web app opens at `http://localhost:4200`; the API listens on port 3000 by default. Set `PORT` to change the API port. Run `npm run test:e2e` for browser checks; the suite starts isolated services and mocks external providers.

## Main code locations

| Area                                             | Code                                        |
| ------------------------------------------------ | ------------------------------------------- |
| Angular bootstrap and routes                     | `src/main.ts`, `src/app/core/app.routes.ts` |
| Shared domain/API clients and reusable UI        | `src/app/shared/`                           |
| Client jobs and client book API                  | `server/src/entries/`                       |
| Employee roster, hours, scheduling and reporting | `server/src/employees/`                     |
| Calendar integration                             | `server/src/calendar/`                      |
| Address lookup and usage guardrails              | `server/src/addresses/`                     |
| Broadcast and chat mirror                        | `server/src/communications/`                |
| Browser end-to-end checks                        | `e2e/`                                      |

## Configuration and local data

The checked-in [`.env.example`](../.env.example) lists supported settings. Important database overrides are `ENTRIES_DB_PATH`, `EMPLOYEES_DB_PATH`, `ADDRESS_USAGE_DB_PATH`, and `COMMUNICATIONS_DB_PATH`. Defaults are rooted at the server package's `data/` directory. Explicit relative overrides resolve from the server process working directory. After upgrading, run `npm run migrate:data-paths --prefix server` from the repository root with the API stopped; it safely copies legacy SQLite files to `server/data/` and leaves the originals in `server/server/data/`. If your environment explicitly sets a database path, update it to `./data/<database>.db` after migration.

Each SQLite file applies sequential, transactional schema migrations when its repository opens. Fresh production employee storage starts empty; sample employees seed only non-production setups. For the verified backup and restore commands, see the [SQLite backup and restore runbook](runbooks/sqlite-backup-restore.md). Backups are currently manual local copies; automated schedules, encryption, retention, and offsite storage still need a hosting decision.

## API and integration notes

- Nest routes are mounted without a global prefix; Angular's `/api` proxy is removed before requests reach the server. Thus `/api/entries` in browser code maps to `/entries` in Nest.
- Quo chat webhooks use `POST /communications/chats/webhooks/quo`; Quo delivery callbacks use `POST /communications/webhooks/delivery/quo`. Provider callbacks need a reachable HTTPS API URL in hosted environments.
- `QUO_WEBHOOK_SECRET` and `HOSTINGER_WEBHOOK_SECRET` are optional in the current code. When configured, missing or invalid `x-webhook-signature` values are rejected. Configure secrets before exposing callbacks publicly.
- Webhook signatures are HMAC-SHA256 over the JSON payload serialized by the server. Confirm the provider's signing format before enabling; do not assume a provider integration works from mocked tests alone.
- Quo request caps and auto-pause are optional. The monthly usage counter counts EcoCut API attempts, not dollar cost; the code does not enable a cap by default.
- External-service calls are mocked in browser tests. Passing tests prove local application behavior, not live Google, Quo, or SMTP connectivity.

For route-specific operations, webhook validation, troubleshooting, and release verification, use the [Quo Chats runbook](runbooks/quo-chats.md) and [release checklist](release-checklist.md).

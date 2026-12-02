# EcoCut API

NestJS API for the EcoCut operations app. It serves client jobs, employees and dispatch, calendar, address lookup, Broadcast, and the read-only Quo Chats mirror.

For setup and app topology, start with the root [technical guide](../docs/app-documentation.md) and [System Design Guide](../docs/architecture/current-state.md). Quo-specific procedures are in the [Chats runbook](../docs/runbooks/quo-chats.md).

## Setup and run

From the repository root, install both workspaces and start the API:

```sh
npm ci
npm ci --prefix server
npm run server
```

The API listens on port 3000 by default; set `PORT` to override it. Run `npm start` in another terminal to start Angular at `http://localhost:4200` with `/api` proxied to the API.

Set environment variables in the API process. See the root [`.env.example`](../.env.example); the app does not load `.env` automatically. Keep provider credentials outside Git. Google Calendar, Google Places, Quo, and SMTP configuration is optional when the related feature is not being used.

## Data and safety

SQLite databases default to `server/data/`, anchored to the server package regardless of the current working directory. Relative environment overrides resolve from the server process working directory. To copy databases from the previous `server/server/data/` location, stop the API and run `npm run migrate:data-paths --prefix server` from the repository root. The command uses SQLite's backup API, verifies each copy, and leaves the originals in place. Update any explicit database path overrides to `./data/<database>.db`. Use persistent storage outside disposable environments and verify backups by restoring them.

`x-operator-role` is a demo convention, not authentication. Do not expose write endpoints publicly until real authentication and server-side authorization are implemented and verified.

## Checks

From repository root:

```sh
npm run check:rollout
npm run test:e2e
```

The E2E suite uses isolated temporary databases and mocks external providers. Passing tests do not prove live provider connectivity. See the root [release checklist](../docs/release-checklist.md) before a real rollout.

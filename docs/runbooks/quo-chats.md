# Quo Chats operations

Use this guide to connect the read-only Chats inbox, check mirror sync, handle webhook failures, and avoid losing local data. Chats reads and mirrors Quo history; Broadcast is the app's customer SMS send path.

## Before enabling Quo

1. Set `QUO_API_BASE_URL` to `https://api.quo.com/v1` and provide `QUO_API_KEY`, `QUO_FROM_NUMBER`, `QUO_FROM_NUMBER_ID`, and `QUO_USER_ID` in the server environment.
2. Start the server and open Chats. Check the provider status before running sync.
3. Use **Sync Quo chats**. First sync can scan older conversations and contacts; later syncs use stored cursors.
4. Confirm conversation/message counts and last sync time. Existing mirror data stays readable when Quo is unavailable.

Quo API requests may be subject to provider terms or limits. EcoCut paces requests at 5 per second per server process and records attempts by UTC month. `QUO_API_MONTHLY_REQUEST_LIMIT` can set a request-count cap; `QUO_API_AUTO_PAUSE_AT_LIMIT=true` pauses requests once a positive cap is reached. Both controls are disabled unless configured. The counter is request volume, not a money meter. Multiple server processes sharing one API key are not coordinated by the in-process pacing limit.

## Webhook setup and checks

The Quo Chats callback is `POST /communications/chats/webhooks/quo`. The Quo Broadcast delivery callback is `POST /communications/webhooks/delivery/quo`. Configure the public HTTPS callback URLs in the provider and set `QUO_WEBHOOK_SECRET` in the server environment.

When `QUO_WEBHOOK_SECRET` is set, EcoCut requires an `x-webhook-signature` matching HMAC-SHA256 of the JSON payload as serialized by the server. Missing or invalid signatures are rejected. Check provider signing documentation and test a real signed delivery in a safe environment before relying on callbacks. Chat webhook event IDs are deduplicated; repeated IDs should not create duplicate mirrored history.

After enabling a callback, verify a signed test event appears once in the local chat mirror or delivery analytics. If webhook delivery fails, manual Chats sync can restore Quo history; it does not replace delivery callbacks for Broadcast analytics.

## Troubleshooting

| Symptom                                    | Check                                                                                       | Action                                                                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Provider says unconfigured                 | Required `QUO_*` variables are present in the server process                                | Correct environment values and restart the server. Never paste API keys into chat or commit them.                      |
| Authentication failed                      | API key and phone number identifiers match the Quo workspace                                | Re-enter credentials from Quo and retry the health check.                                                              |
| Rate limited                               | Provider status and monthly request count                                                   | Wait before syncing. Reduce manual sync frequency; review cap settings.                                                |
| Temporary outage                           | Quo availability and server connectivity                                                    | Cached history remains available; retry later.                                                                         |
| Connected, but no chats appear             | Correct Quo account/phone, sync mode, pages scanned, and provider page-availability details | Run one backfill if needed; inspect sync diagnostics before repeating it.                                              |
| Webhook rejected                           | `QUO_WEBHOOK_SECRET`, callback route, and exact `x-webhook-signature` format                | Compare provider signing rules with EcoCut's JSON HMAC format; check server logs without logging secrets.              |
| Webhook event appears twice                | Provider event ID and deduplication result                                                  | Retry with the same event ID should be ignored; investigate events with distinct IDs.                                  |
| Local chat mirror disappears after restart | `COMMUNICATIONS_DB_PATH` and storage persistence                                            | Restore the communications database from a verified backup or run a fresh sync if provider history is still available. |

Do not repeatedly run reset/backfill syncs to diagnose a connection. Check health and diagnostics first to limit unnecessary API requests.

## Local database backup and restore

The chat mirror, Quo request counts, Broadcast campaigns, analytics, audit events, and suppressions share `server/data/communications.db` by default. The path is anchored to the server package. Explicit relative `COMMUNICATIONS_DB_PATH` overrides resolve from the server process working directory. For existing installs, stop the API and run `npm run migrate:data-paths --prefix server` from the repository root. It copies each legacy database with SQLite's backup API, checks integrity, refuses to overwrite existing targets, and leaves old files in `server/server/data/` as safety copies. Update any explicit path override to `./data/communications.db`.

Use SQLite's online backup API or a supported SQLite backup tool while the application is running. Verify the backup by restoring to a separate test path and starting the API against that copy. Do not copy only the live `.db` file while WAL mode is active. Also back up entries, employees, and address-usage databases separately; there is no all-database transaction or combined backup in the app.

## Source references

- Quo routes and provider handling: `server/src/communications/communications.controller.ts`
- Signature checks, sync, health, and failure text: `server/src/communications/chats/communications-chats.service.ts`
- Request limits and counters: `server/src/communications/chats/quo-api-guardrails.service.ts`
- Environment parsing: `server/src/communications/communications.config.ts`
- Communications storage: `server/src/communications/communications.db-path.ts` and `server/src/communications/chats/communications-chats.repository.ts`
- User-facing chats behavior: `src/app/features/communications/chats/`

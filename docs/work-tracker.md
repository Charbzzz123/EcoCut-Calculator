# Work Tracker

Living checklist for in-flight feature work so we never lose track of what€™s done vs. still active. Update this document in the same PR as the related code change.

## œ... Completed

| Task                                                                 | Done       | Notes                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CH-0 Chats scope + UX contract freeze                                | 2026-04-22 | Locked chats epic scope, phased CH-0..CH-12 implementation plan, client->chat deep-link requirement, and theme parity constraints so future chat slices stay coherent and context-safe if sessions reset.                                                                                                                              |
| CH-1 Quo chat provider foundation                                    | 2026-04-22 | Added typed Quo chat client wrapper (retry/backoff + error categorization), reusable provider health service, and `GET /communications/chats/health` endpoint; SMS transport now reuses the same Quo client to avoid duplicate API logic.                                                                                              |
| CH-2 Chat mirror persistence schema                                  | 2026-04-23 | Added durable SQLite chat mirror tables (`chat_conversations`, `chat_messages`, `chat_client_links`, `chat_sync_cursors`) with idempotent upserts, restart-safe cursor storage, and mirror stats surfaced through `GET /communications/chats/health`.                                                                                  |
| CH-3 Chat incremental sync engine                                    | 2026-04-23 | Added incremental/backfill/reset mirror sync flow with cursor watermarking (`conversations.lastMessageAt`, `messages.lastCreatedAt`, `sync.lastCompletedAt`) plus manual recovery endpoint `POST /communications/chats/sync`; sync uses paginated pull with idempotent upserts and optional reset mode.                                |
| CH-4 Quo webhook ingestion pipeline                                  | 2026-04-23 | Added chat webhook endpoint (`POST /communications/chats/webhooks/quo`) with optional HMAC signature enforcement (`QUO_WEBHOOK_SECRET`), payload normalization, dedupe by provider event id, raw webhook audit persistence, and immediate mirror upserts for conversation/message updates.                                             |
| CH-5 Chats backend API surface                                       | 2026-04-23 | Added mirror-backed conversation list/search/thread/read endpoints with pagination and unread tracking. The old chat-send endpoint was removed; Broadcast is now the only EcoCut SMS send path.                                                                                                                                                  |
| CH-6 Client <-> Quo contact sync                                     | 2026-04-24 | Added client-contact sync hooks on entries create/update/client-edit, link management endpoints (`/communications/chats/links/*`), unlinked conversation queue/resolve endpoints, and safer link reassignment so one Quo contact can be re-bound to a new canonical client id without breaking mappings.                               |
| CH-7 Home + routing entrypoint                                       | 2026-04-24 | Added `/communications/chats` as a lazy frontend route with a theme-aligned launch shell and a `Chats` quick action on the home dashboard so operators can open the future Quo inbox workspace directly.                                                                                                                               |
| CH-8 Chats UI MVP                                                    | 2026-04-26 | Added the `/communications/chats` UI with provider/mirror status cards, searchable conversation list, active thread view, unread clearing, empty/error/loading states, and mobile stacked list-to-thread behavior. The composer was later removed under S11.                                                                                     |
| CH-8B Chats manual sync UX                                           | 2026-04-29 | Added an operator-facing `Sync Quo chats` action in the Chats inbox, sync success/error feedback, and empty-state guidance so connected-but-empty mirrors can be populated from the UI without using PowerShell.                                                                                                                       |
| CH-8C Quo contact hydration + older chat paging                      | 2026-04-30 | Manual chat sync now runs a larger backfill, hydrates conversation names/emails from Quo contacts by matching participant phone numbers, and the Chats inbox can load older conversation pages beyond the first visible batch.                                                                                                         |
| CH-8D Quo sync diagnostics + visibility                              | 2026-05-07 | Sync responses now include contact scan/page counts, matched phones, hydrated-name counts, provider page availability flags, and the Chats UI shows a clear operator-facing sync summary plus provider error detail when sync fails.                                                                                                   |
| CH-8E Local Quo contact cache + freshness                            | 2026-05-08 | Added durable Quo contact cache tables, cache-first chat name hydration, contact-cache freshness diagnostics, and tests so synced Quo names survive restarts without blind full scans every sync.                                                                                                                                      |
| CH-8F EcoCut client -> Quo contact source of truth                   | 2026-05-08 | Client create/update flows now create or update the matching Quo contact, persist the client-contact link, and immediately reconcile the local Quo contact cache so chat names stay hydrated without waiting for a full sync.                                                                                                          |
| NAV-5 Alert/banner enter-exit motion                                 | 2026-04-12 | Added shared alert/toast motion utility (`motion-alert`) in global styles for validation/state/banner surfaces, plus delayed close handling for Start Next Job save toast so success/error feedback no longer appears/disappears abruptly while still respecting reduced-motion preferences.                                           |
| NAV-4 Collapse/expand motion unification                             | 2026-04-12 | Added shared collapse utility motion (`motion-collapse`) in global styles and wired it into Start Next Job + Broadcast progressive-disclosure sections (workflow status, advanced panels, analytics panel/details, manual-add panel, per-client override) with reduced-motion fallback and hidden-state inert handling.                |
| NAV-3C Non-shared popover/menu motion parity                         | 2026-04-12 | Audited remaining non-shared popovers and aligned Home CTA/dropdown menus with the same open-close motion baseline (fade/slide + visibility handoff + reduced-motion fallback) so they no longer pop in/out abruptly compared to shared dropdown/popover components.                                                                   |
| NAV-3B Address suggestion popover open-close motion baseline         | 2026-04-12 | Added delayed close fade/slide motion for the shared address suggestion popover (`AddressAutocompleteFieldComponent`) with reduced-motion fallback so suggestion lists do not snap closed; updated component specs for close-timer rendering behavior.                                                                                 |
| NAV-3A Select dropdown open-close motion baseline                    | 2026-04-12 | Added fade/slide open-close motion for shared `SelectDropdownComponent` menus (including delayed close render and reduced-motion fallback) so dropdown options no longer disappear abruptly; updated shared dropdown and broadcast specs for close-timer behavior.                                                                     |
| NAV-2 overlay/modal transition baseline                              | 2026-04-12 | Added shared open/close motion for client detail overlay, client entry editor overlay, entry modal shell/backdrop, and broadcast confirmation modal/backdrop with reduced-motion fallbacks; updated related specs for delayed close timing.                                                                                            |
| UX-13D micro-interaction coverage pass                               | 2026-04-11 | Added shared surface transition baseline for `*-card` / `*-panel` / `*-banner` classes in `src/styles.scss`, plus subtle hover + fill-width motion in shared calendar day/week/month cards so non-button UI surfaces now animate consistently without per-feature duplication.                                                         |
| NAV-1 route transition baseline                                      | 2026-04-11 | Added app-level route transition baseline on navigation (`AppComponent` + `router-outlet`) using shared motion tokens with reduced-motion fallback so top-level page changes no longer snap abruptly.                                                                                                                                  |
| UX-13C global interaction motion coverage pass                       | 2026-04-11 | Extended shared motion baseline in `src/styles.scss` to cover common controls (buttons, form inputs, chips, dropdown triggers/options, address suggestions, key cards) and added missing hedge/icon transitions so interaction feedback remains consistent across the app without per-feature duplication.                             |
| UX-13A global motion token baseline + transition cleanup             | 2026-04-11 | Added shared motion tokens in `src/styles/theme.scss` (`fast/base/slow/panel`, standard/emphasis easing, lift distance), centralized reduced-motion handling in `src/styles.scss`, and migrated key feature transitions (Start Next Job, Home, Broadcast, Manage Employees, Clients, shared dropdown/calendar) to token-based timings. |
| UX-13B Motion sweep final pass                                       | 2026-04-11 | Completed a final transition audit and removed the remaining hard-coded motion timings in low-impact styles (`src/styles/brand.scss`, shared calendar fade animation), with reduced-motion fallback retained so all feature transitions now follow shared motion tokens.                                                               |
| Calendar scheduler component extraction (shared reuse)               | 2026-04-11 | Extracted the calendar schedule UI into shared `CalendarSchedulerComponent` and kept `EntryScheduleSectionComponent` as a thin wrapper, so we can reuse the same day/week/month scheduler in other features without changing current entry-modal behavior/styles.                                                                      |
| Calendar scheduling multi-view upgrade (day/week/month)              | 2026-04-10 | Added Day/Week/Month mode toggle plus Prev/Today/Next navigation in the entry modal schedule block, with week/month quick-glance day cards (event count + busy meter + preview text) that click through to day mode without changing drag-select behavior in the existing day timeline.                                                |
| Address rollout Phase B (shared autocomplete field extraction)       | 2026-04-10 | Added reusable `AddressAutocompleteFieldComponent` and swapped Entry Modal, Start Next Job, and Manage Employees history editor to use the same suggestion UI/events. This removes duplicate markup, keeps address UX consistent, and centralizes future address field updates in one place.                                           |
| Address rollout Phase A (entry modal + backend guardrails)           | 2026-04-07 | Added Nest `addresses` module (`/addresses/suggest`, `/addresses/validate`, `/addresses/usage`) with monthly SQLite usage tracking + caps, wired entry modal address suggestions/validation, and added query caching + debounce controls to reduce paid provider calls.                                                                |
| JX-7 Start Next Job UX/test/docs hardening final sweep               | 2026-04-06 | Re-ran full quality gates (`npm run lint:workspace`, `npm run test:ci`, `npm run build`, `cd server && npm run lint`, `npm run test`, `npm run check`) and finalized tracker/docs alignment for the JX flow now that JX-7A/JX-7B are shipped.                                                                                          |
| JX-7B Start Next Job blocker-action affordances                      | 2026-04-06 | Added action chips on draft blocker rows (`Fix in Step 1`, `Go to Step 2`, `Open continuity`) so operators can jump directly to the correct panel/advanced section instead of manually searching for what to fix.                                                                                                                      |
| JX-7A Start Next Job global feedback toast + text cleanup            | 2026-04-06 | Added a global save feedback toast (success/error/saving) visible across all Start Next Job steps with dismiss support for non-saving states, and replaced broken separator glyphs in trend cards with clean ASCII output for consistent rendering.                                                                                    |
| JX-6C Server lifecycle reporting parity                              | 2026-03-30 | Added backend lifecycle reporting parity (`GET /employees/reporting/lifecycle`) so exports/dashboards can read completed-on-time, completed-late, scheduled-late, and continuity counts with the exact same metric rules already used by Start Next Job and Manage Employees UI cards.                                                 |
| JX-6B Unified late/on-time + continuity metrics                      | 2026-03-30 | Added one shared lifecycle metric helper for Employees + Start Next Job so completed-on-time, completed-late, scheduled-late, and continuity counts are derived with identical rules across both modules.                                                                                                                              |
| JX-6A Start Next Job post-mutation board reconciliation              | 2026-03-30 | After assignment/history lifecycle mutations, the Start Next Job facade now re-syncs readiness/history/job-options from `/api/employees/*` to prevent optimistic UI drift and keep crew selection, scheduled-history actions, and analytics aligned with the backend source of truth.                                                  |
| JX-5 Continuity runs for completed jobs                              | 2026-03-30 | Completed linked jobs now require advanced continuity metadata (category + reason), and saving creates a new scheduled follow-up segment linked to the latest completed source record while preserving the original completed history entry.                                                                                           |
| JX-4 Manual mid-job crew clock-out                                   | 2026-03-30 | Added per-employee `Clock out member` action for active runs (`POST /employees/history/:entryId/clock-out`) with optional reason notes persisted for payroll/audit context, while keeping `End job` for full-run closeout.                                                                                                             |
| JX-3 Active run lifecycle (start/end)                                | 2026-03-30 | Added runtime `Start job` / `End job` lifecycle for scheduled assignments with new endpoints (`POST /employees/history/:entryId/start` and `/end`), active-run guards (no edit/cancel/reassign while active), cross-run employee blocking, and synchronized readiness/history/hours updates in API + UI.                               |
| JX-2 Job status model + picker defaults                              | 2026-03-30 | Added normalized job-option status (`scheduled`, `late`, `completed`) across API + frontend, sorted picker results by status priority, defaulted the picker to scheduled/late entries, and moved completed entries behind an explicit advanced toggle with matching tests.                                                             |
| JX-1 Start Next Job job-first draft flow                             | 2026-03-30 | Reordered `/jobs/start` to open on Job details first, made linked-job mode explicit/required (`linked` vs `manual`), moved selector into primary controls, and updated step gating to `Job -> Crew -> Review` with matching validation/tests.                                                                                          |
| UX-12 Start Next Job single-step workspace pass                      | 2026-03-29 | Reworked `/jobs/start` into a true guided flow: only one major step panel is visible at a time (Crew, Draft, Review, or Scheduled History), with clear Back/Continue controls and a simplified top workflow strip that keeps readiness status without duplicating full sections.                                                       |
| UX-11 Start Next Job progressive disclosure pass                     | 2026-03-29 | Added collapsible workflow/details, collapsible Step 2 advanced controls, moved primary save action into Step 3 review, and added collapsible analytics/history sections with step-jump auto-expand behavior to reduce overload while preserving full controls.                                                                        |
| UX-10 Start Next Job linked-client assignment sync                   | 2026-03-29 | Added linked client-job selection in `/jobs/start` Step 2 (via `/employees/job-options`) so draft metadata auto-fills from saved entries and assignment saves now persist `jobEntryId` across scheduled history + assignment hours for end-to-end traceability.                                                                        |
| UX-9 hours-to-history job-link workflow                              | 2026-03-29 | Added job-linked hours logging in Manage Employees (`No linked job` fallback included), surfaced `/employees/job-options` from saved Entries jobs, and synchronized linked manual-hours edits/deletes with matching completed history rows so timelines and payroll stay aligned.                                                      |
| UX-8 Manage Employees workspace mode pruning                         | 2026-03-26 | Removed redundant global workspace pills (`Profile editor`, `Hours editor`, `History timeline`) and kept only global context pivots (`Roster focus`, `Clock board`, `Assignment readiness`); profile/hours/history now open from employee card actions.                                                                                |
| UX-7 Manage Employees top-of-page declutter pass                     | 2026-03-26 | Moved canonical employee counts + summary cards into the controls area, removed the static workflow block, made Workspace mode compact/sticky, reduced top spacing, and de-emphasized the back chip so roster operations appear sooner.                                                                                                |
| UX-6 validation + accessibility clarity pass                         | 2026-03-26 | Added required semantics, assertive live-region validation messaging, and ARIA pressed/expanded states across Manage Employees + Start Next Job controls/forms.                                                                                                                                                                        |
| UX-5 interaction/state consistency pass                              | 2026-03-26 | Unified workspace action/chip tokens, loading/error/empty state treatments, and shared state language so Employees and Start Next Job surface matching feedback patterns.                                                                                                                                                              |
| UX-4 analytics progressive disclosure                                | 2026-03-26 | Start Next Job keeps KPI summaries visible by default while detailed trend cards stay behind Show/Hide details for lower cognitive load.                                                                                                                                                                                               |
| UX-3 Start Next Job step-flow simplification                         | 2026-03-26 | Added step-lock navigation, progress status rows, and continue actions so operators move through crew selection, draft completion, and review/save in order.                                                                                                                                                                           |
| UX-2 Manage Employees flow simplification                            | 2026-03-26 | Shipped roster-first workspace mode switching (clock/profile/hours/history/readiness) with progressive panel visibility to reduce page clutter.                                                                                                                                                                                        |
| UX-1 information hierarchy pass (Employees + Jobs)                   | 2026-03-26 | Added explicit primary vs advanced control grouping in both Manage Employees and Start Next Job drafts, while keeping workflow strips/jump navigation prominent for orientation.                                                                                                                                                       |
| Manage Employees Phase ME-21 cross-run trend analytics               | 2026-03-21 | Added analytics window shortcuts (7/30/90/custom) plus per-day cross-run trend cards in Start Next Job Step 2 (hours-share bar, status mix, completion/cancellation rates) and extended CSV export with trend rows for reporting.                                                                                                      |
| Manage Employees Phase ME-20 route-level variance drill-down         | 2026-03-21 | Added route-level variance cards in Start Next Job Step 2 (per-site tracked/scheduled/completed/cancelled counts, average-hours variance vs crew average, and latest scheduled slot) plus CSV export rows for route trends.                                                                                                            |
| Manage Employees Phase ME-19 per-employee trend drill-down           | 2026-03-21 | Added per-employee trend cards in Start Next Job Step 2 (tracked status counts, hours, completion/cancellation rates, and latest site/schedule context) so dispatchers can compare crew momentum directly in the board.                                                                                                                |
| Manage Employees Phase ME-18 date-range analytics window             | 2026-03-21 | Added Start Next Job analytics date-range filters (`From` / `To`) with invalid-range guardrails plus range-aware CSV export metadata, so dispatchers can isolate specific scheduling windows before sharing reports.                                                                                                                   |
| Manage Employees Phase ME-17 assignment analytics export             | 2026-03-21 | Added CSV export from Start Next Job Step 2 so schedulers can download selected-crew analytics plus underlying history rows (status/hours/site windows) for reporting and handoff without leaving the board.                                                                                                                           |
| Manage Employees Phase ME-16 assignment analytics panel              | 2026-03-21 | Added Start Next Job analytics in Step 2 (tracked/scheduled/completed/cancelled counts, total/average hours, completion/cancellation rates, and unique sites) powered by selected crew history so schedulers get fast operational context before dispatch.                                                                             |
| Manage Employees Phase ME-15 optimistic reconciliation flow          | 2026-03-21 | Updated Start Next Job mutations to patch scheduled history/readiness in-place (single + bulk complete/cancel/reassign + schedule edits) with rollback on API failure, so the board no longer relies on full reloads after every action.                                                                                               |
| Manage Employees Phase ME-14 bulk scheduled lifecycle actions        | 2026-03-21 | Added Start Next Job bulk-selection controls so operators can select multiple scheduled history rows and run complete/cancel actions in one pass, with partial-failure feedback and selection state that stays in sync after refreshes.                                                                                                |
| Manage Employees Phase ME-13 assignment reassignment workflow        | 2026-03-21 | Added `POST /employees/history/:entryId/reassign` plus Start Next Job UI wiring so schedulers can move scheduled entries to a different active crew member (with overlap checks) while linked assignment-hours rows stay synchronized.                                                                                                 |
| Manage Employees Phase ME-12 assignment edit/cancel lifecycle        | 2026-03-21 | Added schedule edit + cancel endpoints (`PATCH /employees/history/:entryId/schedule`, `POST /employees/history/:entryId/cancel`) and wired Start Next Job history cards to edit, complete, or cancel scheduled entries while keeping linked assignment-hours rows in sync.                                                             |
| Manage Employees Phase ME-11 assignment completion workflow          | 2026-03-21 | Added `POST /employees/history/:entryId/complete` plus Start Next Job history actions so schedulers can mark scheduled crew entries complete, refresh readiness totals immediately, and keep assignment lifecycle updates inside the same scheduling board.                                                                            |
| Manage Employees Phase ME-10 assignment persistence wiring           | 2026-03-21 | Added `POST /employees/assignments/start-next-job` so Start Next Job saves scheduled history rows plus assignment-source hours entries, updates roster activity, and immediately feeds Manage Employees timeline/payroll views after refresh.                                                                                          |
| Manage Employees Phase ME-9 clock-in / clock-out workflow            | 2026-03-21 | Added role-guarded clock cards in `/employees/manage` and backend `POST /employees/hours/clock`; sessions persist into hours with `source=clock`, `clockInAt`, `clockOutAt`, actor role, and timestamp so payroll reconciliation has a durable audit trail.                                                                            |
| Manage Employees Phase ME-8 Start Next Job assignment board          | 2026-03-21 | Added `/jobs/start` board with crew picker, readiness-based status badges, assignment draft validation, and conflict checks powered by `/employees/readiness` + `/employees/history` before draft confirmation.                                                                                                                        |
| Manage Employees Phase ME-7 tests/docs/rollout checklist             | 2026-03-21 | Re-ran quality gates after backend employee typing fixes (`npm run lint:workspace`, `npm run test:ci`, `npm run build`, and `cd server && npm run check`) and synced functional/technical docs so the employee workspace status reflects the shipped backend wiring.                                                                   |
| Manage Employees coverage hardening for API wiring edge cases        | 2026-03-21 | Added facade/shell regression specs for backend mutation failures, fallback API message parsing, readiness fallback rendering, empty-history + scheduled-history UI states, and optional payload normalization branches so backend-wired behavior stays stable.                                                                        |
| Manage Employees frontend wiring to backend employees API            | 2026-03-21 | Replaced seeded `EmployeesDataService` data with `/api/employees/*` HTTP calls (roster/hours/history/readiness plus profile/hours mutations) and forwarded operator-role headers so backend permission rules apply to live UI actions.                                                                                                 |
| Manage Employees Phase ME-4 backend role permissions API             | 2026-03-21 | Added Nest `employees` module (`/employees/roster`, `/employees/hours`, `/employees/history`, `/employees/readiness`) with owner/manager permission enforcement on profile/hours mutations and persisted employee snapshot storage.                                                                                                    |
| Manage Employees Phase ME-6 Start Next Job readiness wiring          | 2026-03-21 | Added a facade-level readiness contract (availability state, upcoming windows, next available time, conflict detection, completed/scheduled rollups) plus a shell preview panel so the future Start Next Job board can consume assignment data without duplicating logic.                                                              |
| Manage Employees Phase ME-5 per-employee job history timeline        | 2026-03-21 | Added an employee job-history timeline panel with site/address, scheduled window, status, and per-employee rollups (jobs, completed/scheduled counts, total hours, recent site) for upcoming Start Next Job assignment workflows.                                                                                                      |
| Manage Employees Phase ME-3 profile create/edit/archive              | 2026-03-21 | Added owner-safe profile editor with strict phone/email/rate validation, duplicate detection, soft-archive action, and manager capability guards that block owner-only profile/archive actions.                                                                                                                                        |
| Manage Employees Phase ME-2 roster + search/filter                   | 2026-03-21 | Added facade-driven roster loading with search + status filters, summary metrics, and explicit loading/error/empty UI states in `/employees/manage`.                                                                                                                                                                                   |
| Manage Employees Phase ME-1 route + shell scaffold                   | 2026-03-21 | Added `/employees/manage` route plus standalone shell scaffold matching shared dark-evergreen styling, with phased placeholders for roster/profile/hours/history slices.                                                                                                                                                               |
| Backfill schedule controller + duplicate guard specs                 | 2026-03-06 | Added focused unit suites for EntryModalScheduleController and EntryModalDuplicateGuard so the extracted logic is regression-proof on its own.                                                                                                                                                                                         |
| Establish core/features/shared structure                             | 2026-03-06 | Home + Clients now live under `src/app/features/...`, the shell/config/routes moved to `src/app/core`, and `src/app/shared/README.md` guides reuse.                                                                                                                                                                                    |
| Finalize entry modal façade + schedule controller split              | 2026-03-06 | Duplicate-guard + scheduling logic now live in dedicated classes, but handlers/view-models are proxied through the façade so specs/UI stay intact.                                                                                                                                                                                     |
| Extract reusable UI + domain libraries                               | 2026-03-06 | Entry modal + controllers now live under @shared/ui/entry-modal, plus shared brand/back components keep features from importing each other.                                                                                                                                                                                            |
| Restore schedule form controls to legacy styling                     | 2026-03-05 | Entry schedule component now carries the same pill inputs/ghost buttons as before extraction, so date/time fields and CTAs match the original UI.                                                                                                                                                                                      |
| Prevent client collisions when phone numbers repeat                  | 2026-03-05 | computeClientKey now combines phone digits with address/name fallbacks; new Jest spec ensures two clients with the same phone stay distinct.                                                                                                                                                                                           |
| Add client duplicate match API                                       | 2026-03-05 | `/entries/clients/match` now surfaces backend suggestions (email/phone/address/name) before logging a job; backed by new EntriesService specs.                                                                                                                                                                                         |
| Stand up CI workflow (GitHub Actions)                                | 2026-03-05 | `ci.yml` runs `npm run lint`, `npm run test:ci`, `npm run build`, and the Nest `npm run check`.                                                                                                                                                                                                                                        |
| Mock calendar APIs in Angular specs                                  | 2026-03-05 | Specs import `CalendarEventsServiceStub` so no tests hit `/api` during unit runs.                                                                                                                                                                                                                                                      |
| Add Nest server Jest coverage                                        | 2026-03-05 | Added specs for EntriesRepository, CalendarService, and CalendarController; `npm run check` now runs lint + Jest.                                                                                                                                                                                                                      |
| Normalize docs encoding                                              | 2026-03-05 | Re-encoded `docs/*.md` as UTF-8 so curly quotes/dashes render correctly.                                                                                                                                                                                                                                                               |
| Document env + secrets template                                      | 2026-03-05 | Added `.env.example` plus guidance in app-documentation.md so onboarding devs know which vars to set.                                                                                                                                                                                                                                  |
| Add `npm run clean` to purge artifacts                               | 2026-03-05 | Script uses `rimraf` to remove dist/, coverage/, server/dist/, server/coverage/, and JSON snapshots.                                                                                                                                                                                                                                   |
| Align ESLint setup for Nest server                                   | 2026-03-05 | Flat config now scopes Angular rules to `src/` and adds a server-specific block using `server/tsconfig.json`.                                                                                                                                                                                                                          |
| Restyle Clients page to match the dark Evergreen theme               | 2026-03-04 | Banner + controls reuse home branding/CTA tokens.                                                                                                                                                                                                                                                                                      |
| Normalize client search to ignore phone punctuation                  | 2026-03-04 | Search strips masking characters before matching.                                                                                                                                                                                                                                                                                      |
| Job entries show scheduled slot, desired budget, hedge plan          | 2026-03-05 | Drawer mirrors Google Calendar payload.                                                                                                                                                                                                                                                                                                |
| €œLast serviced / last job date€ respect future bookings             | 2026-03-04 | Only completed jobs update €œLast job€; future jobs fill €œNext job.€                                                                                                                                                                                                                                                                  |
| Client/job edit & delete actions (no calendar sync)                  | 2026-03-04 | Drawer exposes edit/delete with optimistic updates; calendar handled separately.                                                                                                                                                                                                                                                       |
| Hedge plan displayed per job in client drawer                        | 2026-03-04 | Uses same structure as calendar descriptions.                                                                                                                                                                                                                                                                                          |
| Rule: keep repo clean (no stray compiled files committed)            | 2026-03-03 | Added to general-instructions.md and enforced in reviews.                                                                                                                                                                                                                                                                              |
| Extract entry-modal.spec helpers into shared test utilities          | 2026-03-05 | Calendar/hedge harness moved to testing helpers + tsconfig excludes from coverage.                                                                                                                                                                                                                                                     |
| Extract calendar timeline into standalone component                  | 2026-03-05 | `EntryTimelineComponent` now owns layout/styles/tests; modal stays lean.                                                                                                                                                                                                                                                               |
| Extract calendar scheduling block into EntryScheduleSectionComponent | 2026-03-05 | Dedicated schedule section renders calendar form, slots, conflict UI, and editing banner; modal feeds it view models/handlers.                                                                                                                                                                                                         |
| Break clients-shell component/spec into facade + child components    | 2026-03-05 | Introduced `ClientsFacade`, toolbar, roster, detail drawer, and entry-editor overlays with full specs.                                                                                                                                                                                                                                 |
| Client CRM coverage hardening                                        | 2026-03-05 | Added exhaustive facade/component specs so every template branch is executed and coverage stays 100%.                                                                                                                                                                                                                                  |
| Client summary fallback spec stabilized                              | 2026-03-05 | Rebuilt the shell fixture with a stubbed `statsSnapshot` so the UI shows €œ—€ when no history exists.                                                                                                                                                                                                                                  |
| Split entry-modal feature into standalone subcomponents              | 2026-03-05 | Entry details form, schedule section, footer, and validation helpers are standalone; shell now orchestrates only state/handlers.                                                                                                                                                                                                       |
| Extract entry modal footer + validation helpers                      | 2026-03-05 | Added EntryModalFooterComponent + EntryModalValidationService so the shell delegates CTA + validation logic.                                                                                                                                                                                                                           |
| Persist entry data outside process memory                            | 2026-03-05 | EntriesRepository now writes to a SQLite file (`ENTRIES_DB_PATH`), migrating any legacy JSON snapshot automatically so history persists across restarts.                                                                                                                                                                               |
| Fix Husky/test scripts & lint-staged                                 | 2026-03-05 | Added `test:ci`, left `npm run test` for the coverage viewer, and updated Husky to run lint + test:ci + lint-staged before each commit.                                                                                                                                                                                                |
| Introduce Angular environment configs                                | 2026-03-05 | Added `src/environments/*`, wired file replacements, and pointed HTTP services/tests at `environment.apiBaseUrl`.                                                                                                                                                                                                                      |
| Document durable persistence upgrade plan                            | 2026-03-05 | Added a detailed migration outline (SQLite/Postgres + Prisma) to app-documentation.md so engineering knows the exact next steps.                                                                                                                                                                                                       |
| Highlight conflict override CTA                                      | 2026-03-05 | Conflict banner now adds spacing plus a red Overlap button in entry-schedule-section styles so warnings stand out.                                                                                                                                                                                                                     |
| Wrap entry modal logic in a façade base class                        | 2026-03-05 | Extracted EntryModalFacade so the component shell is thin and ready for future slices.                                                                                                                                                                                                                                                 |
| Stabilize coverage temp output path                                  | 2026-03-10 | Coverage now pre-creates `coverage/ecocut-calculator/.tmp` and Vitest reports into `coverage/ecocut-calculator` to avoid intermittent ENOENT failures.                                                                                                                                                                                 |
| Coverage hardening Phase 1A (overlay forwarding + banner getter)     | 2026-03-10 | Added forwarding/getter specs for client overlays and brand banner; baseline improved to 99.32% statements and 97.21% functions.                                                                                                                                                                                                       |
| Coverage hardening - Phase 1 (Clients surface)                       | 2026-03-16 | Completed exhaustive Clients surface specs and branch coverage so the full clients feature now reports 100% per-file coverage.                                                                                                                                                                                                         |
| Coverage hardening - Phase 2 (Entry modal core branches)             | 2026-03-16 | Closed remaining branches in modal facade/schedule/duplicate/timeline paths; modal feature now reports 100% per-file coverage.                                                                                                                                                                                                         |
| Coverage hardening - Phase 3 (Shared utilities and minor gaps)       | 2026-03-16 | Added missing branch coverage for panel store, builder, banner, and shared test helpers; all shared utility files are now fully covered.                                                                                                                                                                                               |
| Coverage hardening - Phase 4 (Guardrails + CI threshold handling)    | 2026-03-16 | Added deterministic per-file threshold enforcement (99% floor, currently passing at 100%) and documented/validated the guardrails in CI workflow.                                                                                                                                                                                      |
| Broadcast Phase 0 defaults locked                                    | 2026-03-16 | Locked MVP channels, caps, permissions, consent windows, unsubscribe behavior, and deliverability requirements before implementation.                                                                                                                                                                                                  |
| Broadcast Phase 1 route + shell scaffold                             | 2026-03-16 | Added `/communications/broadcast` route and standalone shell that reuses the Clients/Home visual language with starter metrics and planning cards.                                                                                                                                                                                     |
| Broadcast Phase 2 audience + channel builder                         | 2026-03-16 | Added `BroadcastFacade` + shell filters (query, channel, service window, upcoming window), eligibility counts, exclusion summaries, and dispatch validation.                                                                                                                                                                           |
| Broadcast Phase 3 template composer + merge preview                  | 2026-03-16 | Added merge-token composer controls, SMS segment metrics, per-client rendered preview, and facade/template tests to keep broadcast coverage at 100%.                                                                                                                                                                                   |
| Broadcast Phase 4 layered personalization + overrides                | 2026-03-16 | Added segment rules, channel variants, per-client override controls, deterministic layer priority, and active-layer preview tracing with full coverage.                                                                                                                                                                                |
| Broadcast Phase 5 test-send + confirmation modal                     | 2026-03-16 | Added schedule mode controls, test destination fields, modal confirmation flow, status banners, accessibility handling, and full coverage for all new branches.                                                                                                                                                                        |
| Broadcast Phase 6 backend delivery engine                            | 2026-03-17 | Added Nest `communications` module (`/communications/test`, `/communications/dispatch`, campaign status endpoints), Hostinger/Quo provider adapters, retries/throttling, and frontend delivery wiring via `BroadcastDeliveryService`.                                                                                                  |
| Broadcast Phase 7A suppression endpoints + enforcement               | 2026-03-17 | Added unsubscribe/resubscribe endpoints (`/communications/suppressions/*`) and suppression checks during test/dispatch sends so opted-out addresses/numbers are skipped and counted.                                                                                                                                                   |
| Broadcast Phase 7B approval workflow + immutable campaign audit      | 2026-03-17 | Added manager approval gating (`pending_approval`), owner approve/cancel endpoints, and append-only campaign audit timeline (`/communications/campaigns/:campaignId/audit`).                                                                                                                                                           |
| Broadcast Phase 7C webhook ingestion + campaign analytics            | 2026-03-17 | Added delivery webhook ingestion (`/communications/webhooks/delivery`) and per-campaign analytics endpoint (`/communications/campaigns/:campaignId/analytics`) with unsubscribe/resubscribe synchronization.                                                                                                                           |
| Broadcast Phase 7D provider webhook adapters + signature validation  | 2026-03-17 | Added provider-specific webhook route (`/communications/webhooks/delivery/:provider`), normalized Quo/Hostinger payload mapping, and HMAC signature checks when webhook secrets are configured.                                                                                                                                        |
| Broadcast Phase 7E durable communications persistence                | 2026-03-17 | Campaigns, pending approvals, audit timeline, analytics events, and suppression lists now persist to SQLite (`COMMUNICATIONS_DB_PATH`) so state survives restarts.                                                                                                                                                                     |
| Broadcast Phase 8A rollout gate automation + e2e smoke suite         | 2026-03-17 | Added `npm run check:rollout`, communications e2e coverage (`server/test/communications.e2e-spec.ts`), and a release checklist (`docs/release-checklist.md`) for staging and production sign-off.                                                                                                                                      |
| Quality gates + rollout                                              | 2026-03-17 | Completed first staging dry run and production sign-off using `docs/release-checklist.md` and rollout automation.                                                                                                                                                                                                                      |
| Broadcast UX polish (audience + safety workflow)                     | 2026-03-17 | Added recipient eligibility badges, cleaner themed scroll/checkbox controls, preview next/previous navigation, mandatory Step 2 channel confirmation, send-readiness checklist + blocking reasons, and a live pre-send SMS estimate panel in USD.                                                                                                  |
| CH-9 client-aware chat header + deep-link                            | 2026-05-08 | Added client-book chat links, linked client ids on mirrored chat summaries, route query auto-open for `/communications/chats?clientId=...`, and a thread header context card with client job totals/last/next context.                                                                                                                 |
| CH-10 Quo request guardrails                                           | 2026-12-01 | Throttled all Quo API calls to 5 requests/second against Quo's documented 10/second API-key limit, added persistent monthly request/success/failure/429 counters, 75%/90%/100% cap warnings, optional fail-closed auto-pause, and a Chats usage panel. |
| S11 Chats read-only / SMS send boundary                              | 2026-12-01 | Removed the chat composer and chat-send endpoint. Broadcast is the sole EcoCut SMS send path. Updated Quo SMS estimate to $0.01 USD per US/Canada segment and added Unicode-aware conservative segment counting.                                                                                                                              |

## Browser verification (2026-09-30)

- Added Playwright Chromium checks for dashboard navigation, entries, clients, calendar scheduling with an isolated provider mock, employees, manual and linked job assignments and run lifecycle (including early crew exit), broadcast preparation and dispatch confirmation, Chats, and mobile layouts.
- Runs use temporary SQLite databases and independent frontend/backend ports. CI runs the suite and uploads traces on failure.
- Browser checks exposed and fixed stale client drawers after last-job deletion and native form submission during chat replies.
- Production authentication is not implemented. Verify Google Calendar, Maps, Quo, and SMTP configuration, data handling, costs, and live failure behavior before launch; see [provider boundaries](provider-boundaries.md).

## Production readiness — next work in order

The [production roadmap](production-roadmap.md) defines the milestones. Work in dependency order. P0 blocks real data, P1 blocks the first supported release, and P2 follows launch.

| ID | Priority | Task and status | Depends on | Done when |
| --- | --- | --- | --- | --- |
| PROD-1 | P0 | Release scope and operating targets recorded. Owner decisions remain open | — | Confirm retention, monthly budget, launch owners and pilot participants in the product guide |
| PROD-1B | P0 | Define and implement safe deletion before live data | PROD-1A policy approval, PROD-2 provider checks, PROD-3E | Reject whole-client deletion during an active run. Preserve required records and other companies' data. Track provider cleanup, reimport prevention and restore reconciliation. |
| PROD-2 | P0 | Provider/data-flow research recorded. **Blocked before real data:** company-specific privacy review and actual provider account checks are not complete; the responsible person and account terms/regions still need confirmation. This does not block synthetic development. | — | Name privacy-responsible persons, verify actual accounts/contracts/regions, complete applicable assessment and agreements, and confirm quotas/secrets/fallbacks |
| SEC-1 | P0 | Completed 2026-12-03: redact personal data from application logs | PROD-2 inventory | Event titles, client labels/IDs, raw provider bodies and unsafe nested errors stay out of logs and delivery audit details; focused tests prove redaction |
| SEC-2 | P0 | Completed 2026-12-03: fix server production dependency advisories | — | `npm audit --omit=dev` reports zero vulnerabilities; tests and build pass after compatible updates and Nodemailer 10 migration |
| SEC-3 | P1 | Completed 2026-12-07: reviewed remaining development-tool advisories and applied compatible updates. Updated TypeScript-ESLint to 8.74.0 in both workspaces and refreshed safe transitive dependencies, including the vulnerable Picomatch release. Remaining audit: 11 root dev-tool advisories (10 moderate, 1 high) and 19 server dev-tool advisories (moderate); production-only audits are clean. | SEC-2 | Compatible updates and checks are complete; major toolchain choices and unresolved advisories are tracked in SEC-3A; no forced major upgrades were applied |
| SEC-4 | P0 | Completed 2026-12-07: update vulnerable Angular production packages to 21.2.27 and Angular build/CLI to 21.2.32. Frontend production audit is clean. | — | `npm audit --omit=dev` reports zero vulnerabilities; Angular, server and browser checks pass |
| SEC-3B | P1 | Ready: implement the [toolchain upgrade plan](toolchain-upgrade-plan.md), starting with Node 24 in CI. Track any remaining upstream advisories in that plan. | SEC-3A | Clean installs and CI pass on the supported Node version. Implement Angular and server tooling changes in separate PRs as each path is verified |
| PROD-3 | P0 | **In progress.** The non-production External ID tenant, app registrations and email/password sign-in are set up and manually verified. Local MSAL sign-in and API token verification are implemented. PROD-3 remains a release gate; real company data stays unavailable until authorization and isolation pass. See the [test setup runbook](runbooks/entra-external-id-test-setup.md). | Agreed workspace model | Child tasks PROD-3A through PROD-3E pass; no user reaches company data without an active membership |
| PROD-4 | P0 | In progress: port workflow storage to PostgreSQL, import SQLite and prove recovery | PROD-3B schema; PROD-5 for hosted drills | Reconcile all four stores per company, verify atomic job transactions and repeatable import, and demonstrate recovery against recorded incident targets |
| PROD-5 | P0 | Set up staging, benchmark regions and prove release pipeline | Can start with synthetic data in parallel. Needs PROD-3/4 for full staging | Same artifact passes CI and staging, billing works, region chosen from measurements, DNS/HTTPS and session checks pass, and rollback is rehearsed |
| PROD-5A | P0 | Queued: verify Windows development and Linux staging compatibility | PROD-5 synthetic staging is available and the PROD-4 release candidate is ready | Run the same PostgreSQL migration and reconciliation fixtures locally on Windows and in Linux CI. Deploy the candidate artifact to Linux staging with the intended managed PostgreSQL configuration. Verify startup, sign-in and access, representative reads and writes, and backup, restore and rollback. Record the versions and comparison before PROD-7 launch verification. |
| PROD-6 | P1 | Add operational monitoring and cloud/provider cost controls | PROD-2 + PROD-5 | Alerts, quotas, per-key limits across replicas and backup freshness tested. Operator and incident response assigned |
| PROD-7 | P1 | Verify launch journeys and integrations | PROD-2 through PROD-6, including PROD-5A | Playwright and staged provider checks cover leads through completed jobs, read-only Chats, company switching, and provider outage fallback. Broadcast delivery is gated |
| PROD-7B | P1 | Queued: review UI and UX across the whole app before the owner pilot | PROD-7 and stable staging workflows | Walk through all in-scope screens with synthetic data on desktop and mobile. Check navigation, company switching, forms, loading/empty/error states, keyboard use, readability, and recovery from mistakes. Record screenshots and repro steps, fix launch blockers, and rerun affected Playwright journeys. |
| PROD-8 | P1 | Run owner pilot and cut over | PROD-7 and PROD-7B | Pilot sign-off, restore and rollback evidence, successful import reconciliation and production smoke check. Employee access enabled after permission acceptance |
| PROD-9 | P2 | Plan customer relationships and household shortcuts | PROD-3 | Scope referrals and reciprocal household links, independent contacts and shared addresses within one company. Set acceptance examples before coding |

### PROD-3 company identity and access order

These are child tasks of PROD-3. Keep this order. PROD-4 sits between schema setup and API enforcement because the API cannot isolate records until the company-scoped PostgreSQL stores exist. Use synthetic data until PROD-3E passes. PROD-2's account, privacy, and provider review remains required before real personal/customer data; it does not block this synthetic sign-in proof.

| Order | ID | Status | Task | Depends on | Acceptance |
| ----- | -- | ------ | ---- | ---------- | ---------- |
| 1 | PROD-3A | **In progress.** Tenant and app registrations are set up; local MSAL sign-in and API token verification are implemented. Password sign-in was manually tested. TOTP and billing review still need confirmation. | Set up the Entra External ID test tenant | Email/password plus authenticator TOTP works; SMS stays disabled; confirm the tenant's pricing/billing configuration before enabling any paid method; Angular receives an API access token; NestJS verifies signature, issuer, audience, expiry, and subject; logout and expired/invalid token behavior are clear. Use test identities and no customer data. |
| 2 | PROD-3B | Completed locally | Create the company, identity, and membership schema | PROD-3A token claims confirmed | PostgreSQL 17 synthetic checks passed for active, missing and revoked memberships, disabled users, cross-company reads and writes, and clearing transaction context. See the [company access schema](architecture/postgresql-migration-plan.md#company-access-schema). Live business data and API enforcement remain under PROD-4 and PROD-3C. |
| 3 | PROD-4 | In progress; import slices 4A–4D are completed locally and runtime slice 4E is underway. [Synthetic provider usage reads](architecture/postgresql-migration-plan.md#communications-and-held-broadcasts) support reconciliation before cutover. See the [PROD-4E progress record](history/0002-prod-4e-progress-2026-12-10.md). | Port all four stores and import records with company ownership | PROD-3B | Every imported record maps explicitly to EcoCut or EcoAir; unknown ownership and cross-company links fail closed; reruns do not duplicate data; backups and restores preserve company scope. |
| 4 | PROD-3C | Not started | Enforce identity, membership, and company scope on the API | PROD-3A, PROD-3B, PROD-4 | Every private read/write, search, export, linked record, webhook, and background job uses verified identity and active membership; role/company headers are ignored; pooled DB connections cannot leak the prior request's company context; revocation takes effect on the next protected request. |
| 5 | PROD-3D | Not started | Add the EcoGrand CRM hub and company picker | PROD-3C | Show every company the signed-in user can access, including when they have just one. EcoCut keeps its branding and existing workflow. Add EcoAir as a separate workspace. Switching clears old data, caches, and in-flight requests. Only Charbel can grant or revoke membership. Each user can have one pending request per company. Requests are rate-limited and audited. Only an approved membership grants access. |
| 6 | PROD-3E | Not started | Prove company isolation before real-data pilot | PROD-3C, PROD-3D | Two-company tests prove allowed and denied reads/writes/search/exports/links with a disposable PostgreSQL database and production-like runtime role; include revocation, background work, pooled connections, and browser switching. Use synthetic records. No real-data pilot before evidence passes. |

### PROD-4 storage migration slices

| Order | ID | Status and dependency | Done when |
| ----- | -- | --------------------- | --------- |
| 1 | PROD-4A | Completed locally. PROD-3B. | [Address counter preflight and import](architecture/postgresql-migration-plan.md#address-quota-counters) pass with synthetic PostgreSQL data. Verify original counts and dates, company scope, interrupted imports, concurrent retries and drift rejection. |
| 2 | PROD-4B | Completed locally. PROD-4A. | [Entries preflight and import](architecture/postgresql-migration-plan.md#clients-opportunities-and-jobs) pass with synthetic PostgreSQL data. Preserve legacy links and dates, and reject grouping conflicts and invalid company references before publication. |
| 3 | PROD-4C | Completed locally. PROD-4B. | [Crew import](architecture/postgresql-migration-plan.md#roster-assignments-and-hours) preserves manual hours and historical snapshots and rejects dangling links. |
| 4 | PROD-4D | Completed locally. PROD-4B and provider account mapping. | [Communications import](architecture/postgresql-migration-plan.md#communications-and-held-broadcasts) preserves consent, links, cursors and event keys. Pending Broadcast dispatches are held in a separate archive. |
| 5 | PROD-4E | In progress. Crew, client, opportunity, local-booking and Communications chat reads, read markers, the unlinked queue and contact linking and revision-checked unlinking have synthetic PostgreSQL HTTP coverage with company-scoped access. The synthetic API covers monthly address usage, Communications opt-outs, and held Broadcast inventory by company. Owners can also compare held campaign IDs and totals in a read-only development Broadcast view. Local PostgreSQL rehearses shared Google address caps and owner-authenticated reservations against the selected company's registered account. The reservation endpoint makes no provider calls. The development-only PostgreSQL Chats rehearsal uses the existing inbox, search and thread views with an owner session, including marking viewed messages as read, loading company-scoped linked-client summaries, and linking an unlinked chat to an existing company client or removing a rehearsal-created link after a revision check. The default Chats route and provider sync remain on SQLite. Completed implementation detail is in the [dated PROD-4E progress record](history/0002-prod-4e-progress-2026-12-10.md). The [local PostgreSQL runbook](runbooks/local-postgres.md) covers the disposable storage test workflow. An owner-only development reconciliation page previews all four stores and downloads the complete summary for baseline comparison. The [company reconciliation summary](architecture/postgresql-migration-plan.md#general-sequence) reports counts, lifecycle status breakdowns, accepted quote totals with a manual review count, fingerprints for the client directory, opportunities, bookings, job execution, address counters, imported chat-to-client links and opt-outs, chat routing, read markers and sync state, held Broadcast campaign IDs, Broadcast history, the Quo contact index and usage, and crew hours, rosters, history, and assignments, and recorded import evidence across all four stores. Local commands build a baseline from a verified backup and compare it with the captured summary. A [local logical restore rehearsal](runbooks/local-postgres.md#rehearse-a-logical-restore) verifies all four synthetic stores and restored company access rules. Live Entra, provider and hosted recovery checks remain open. | Integrate remaining PostgreSQL reads and writes, verify provider caps before live use, reconcile all four stores through the app, prove recovery and document cutover. Complete PROD-3C and two-company isolation checks before exposing customer data. No customer-data pilot until release gates pass. |

## Finance implementation backlog

Scope approved for phased work. Keep the existing pre-tenant task order for production readiness. Develop with fictional data while production sign-in is pending. See the [Finance and equipment proposal](finance-and-equipment.md) for workflows and examples.

| Order | ID | Status and dependency | Done when |
| --- | --- | --- | --- |
| 1 | FIN-2 | Completed. FIN-1 scope | Contract balance rules cover exact cents, deposits, partial refunds, cancellation, credits, and repeated requests. Unit tests verify the rules |
| 2 | FIN-3 | Completed for synthetic work. Production integration requires PROD-3E | SQLite prototype saves dated history and corrections, guards retries and competing writes, and verifies accepted-job ownership and company scoping with fixtures |
| 3 | FIN-4 | Complete for synthetic work. FIN-3 | Contracts demo in Finance and a shortcut from accepted jobs. Uses fictional data and shared balance rules. Live finance remains gated on PROD-3E |
| 4 | FIN-5 | Complete for synthetic work. FIN-3 and FIN-4 | Paid expenses, job links, vendor credits, reversals, and company scoped sample receipt views. Live records and receipt files require PROD-3E and verified storage/privacy controls |
| 5 | FIN-6 | Complete for synthetic work. FIN-5 | Equipment register, maintenance history with expense links, status history, and separately recorded sale payments |
| 6 | FIN-7 | Complete for synthetic work. FIN-5 | Effective dates for pay rates, hours approval, locked provider statement review, and separate net pay and remittance records. Live payroll access remains gated |
| 7 | FIN-8 | Ready for synthetic work. FIN-5 through FIN-7 | Add bills, split receipts, reimbursements, service reminders, and monthly exports. Reconcile payments and transfers without counting spending twice |
| 8 | FIN-9 | Queued. FIN-6 through FIN-8 | Add job contribution, season comparisons, and equipment cost reports. Explain incomplete totals and link them to source records |

## In Progress / Backlog

### UX findings from the December 7 walkthrough

These are local UX checks for the first-release review in PROD-7B.

| ID | Priority | Reproduction and expected behavior |
| --- | --- | --- |
| UX-14 | P1 | Broadcast’s audience counts now sit in the page flow on narrow screens. The 320 px browser check selects an audience filter with the counts present. |
| UX-15 | P2 | Client Book now puts Add entry, search and the roster before summary cards. A blank book and a search with zero matches have separate messages. |
| UX-16 | P1 | Dashboard Add Entry retains the draft after a failed response. An in-page retry keeps the booking and entry identifiers and issues no calendar delete. Browser tests simulate a lost calendar response and CRM failures before and after persistence. Live Google verification remains open. |
| UX-17 | P1 | Add Entry moves focus into the dialog, keeps keyboard navigation inside, confirms discarding dirty drafts on Escape and restores focus to Add Entry. |
| UX-18 | P2 | Dashboard actions precede clearly labeled sample figures. The three planned shortcuts are visible and inactive, Chats describes its read-only flow, and Finance separates demos from usage limits. |

| Step   | Task                                               | Owner | Notes                                                                                                                                                                                                                                                                                              |
| ------ | -------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CH-11  | Test + rollout hardening                           | —     | **Completed 2026-12-02.** Added HTTP coverage for Quo history sync, client links, signed/idempotent webhooks, and the absent Chats send route; improved auth/rate-limit/outage guidance and verified cached chats remain readable. Full rollout gate, Playwright and E2E typecheck passed. |
| CH-12  | Final docs + runbook                               | —     | **Completed 2026-12-02.** Rewrote setup and architecture guides, corrected shipped read-only Chats scope and Quo config, and added an operator runbook for sync, webhooks, recovery, and SQLite backups.                                                                                              |
| ADDR-1 | Address provider rollout                           | —     | **In progress 2026-12-02.** Added fail-closed per-attempt caps (1,000/month by default) and an explicit manual-entry fallback across client, job, and employee-history forms. Automated tests use the provider-disabled config; no live Google calls were made. Still verify the Cloud key restrictions, project-wide quota/usage, and cost before launch. |
| ADDR-2 | Address usage + quota UI in Finance                | —     | **Completed 2026-12-02.** Finance now shows monthly address request counts, per-endpoint caps, threshold states, refresh/error handling, and a clearly qualified app-only cost range. The server's automatic cap stop stays always on; no setting can disable the safeguard. Actual billing still requires Google Cloud Billing. |
| DATA-1 | Centralize job display labels                      | —     | **Completed 2026-12-02.** The API now supplies canonical display labels and snapshots client names on jobs and linked employee history/hours. Client and employee history, Start Next Job, trends, and CSV exports use the shared label; legacy linked rows are backfilled. Client renames preserve the original job label. |
| DATA-2 | Define storage migration path                      | —     | **Completed 2026-12-02.** Added transactional per-store schema versions, empty production employee startup, and verified all-four-database backup/restore scripts. The completed work covers local SQLite only. PostgreSQL import and hosted recovery remain under PROD-4. |
| DATA-3 | Normalize SQLite default paths safely              | —     | **Completed 2026-12-02.** All four repositories now share server-rooted paths. Existing installs can use the SQLite online-backup migration command, which checkpoints WAL, verifies copies, refuses overwrites, and keeps originals. |
| CRM-1  | Track opportunity outcomes and client relationship | —     | **Completed 2026-11-27.** Opportunities persist filterable Open / Accepted / Not proceeding outcomes; client status is derived as Lead / Customer / Inactive. History actions, open and to-schedule counts, calendar/execution separation, and legacy backfill are covered by service, UI, and Playwright tests. |
| JX-8   | Fix live job execution status sync                 | —     | **Completed 2026-11-29.** Starting a run now shows In progress on the linked client job; early crew clock-out keeps it active; final run end syncs actual start/end, crew hours, and completion. Failed linked updates roll back the crew change. Verified unit, server, build, and browser flows. |
| JX-9   | Support assigning crew on job day                  | —     | **Completed 2026-12-01.** Accepted dated jobs can remain unassigned until dispatch. Start Next Job now filters out open, declined, undated, active, and finished client jobs; it validates employee availability against the server start time and saves crew clock-ins with the linked In progress state as one operation. Failed client sync rolls back crew history and hours. Verified service, UI, and browser flows. |

### Product and UX follow-up from app review (2026-12-03)

Visual review used the local app with copied sample databases and external providers disabled. No real customer data or provider calls were used. Automated checks also passed: `npm run test:e2e` (32 Playwright tests) and `npm run check:rollout` (lint, unit tests, build, server tests, archive/restore checks). Provider-live behavior and production authentication are not covered by these checks.

| ID | Priority | Task and status | Depends on | Done when |
| --- | --- | --- | --- | --- |
| UX-14 | P1 | **Completed 2026-12-03.** Dashboard actions and labels | PROD-3 not required | Kept deferred Schedule / Performance / Advanced Options shortcuts visible and disabled with a Coming later label until their pages exist; kept live actions on working routes; labeled Finance with its current address-usage capability and planned contract-money scope; described Chats as read-only. Verified with 17 focused unit tests and 6 desktop/mobile Playwright tests. Workspace lint and build passed; build shows existing size-budget warnings. |
| FIN-1 | P1 | Define contract-money tracking and Finance workspace scope | PROD-3 company access; decide data model before PROD-4 schema freeze | Agree job/company money fields and lifecycle, distinguish contract value from collected payments and address-provider costs, resolve invoice/tax/refund scope, and reconcile legacy calculator rules before implementation |
| HOME-1 | P1 | Replace static dashboard demo numbers with real data or honest empty/loading states | Metrics definitions; dashboard remains later scope | No sample financial or job totals appear as live business facts; each displayed metric has a defined source and empty state |
| CRM-2 | P1 | Add useful Client Book filters | PROD-3 company scope before multi-company release | Filter by relationship, open opportunities, To schedule, and service/job details; counts and empty states match the filtered results; filters are keyboard accessible and clearable |
| CRM-3 | P1 | Add a client follow-up queue for open and accepted-unscheduled opportunities | CRM-2; agree follow-up fields before PROD-4 schema freeze | Operators can set a next action and due date, see due/overdue work, complete or reschedule it, and retain context notes; no customer messages are sent |
| UX-15 | P2 | Replace browser-native prompts with accessible themed dialogs | Shared dialog pattern | Delete, status, job completion, clock-out and related note flows use consistent dialogs with clear consequences, focus handling, keyboard support, validation, and cancel paths |
| UX-16 | P2 | Improve Client Book summary layout and correct sample scenarios | CRM-2 | Summary cards remain balanced on desktop and mobile; zero values do not look like warnings; demo fixtures include a genuinely accepted job awaiting a date |

Remaining review findings to carry into the tasks:
- Dashboard amounts, job counts, and weekly employee hours are static sample values. The employee panel also says live data is coming soon. Do not present those sample figures as operational data.
- Client Book has search and refresh but no filters. Its summary row wraps unevenly on desktop, and the **To schedule** card looks warning-colored at zero.
- The sample client named Taylor **ToSchedule** has no accepted unscheduled opportunity, so the name does not match the record's behavior.
- Destructive and note-entry actions use browser-native confirms/prompts in several client, employee, and job flows. Replace them with the shared accessible dialog pattern.
- The Employees and Start Next Job journeys looked coherent in the visual pass. Existing browser tests cover key job execution and client flows.

### JX Plan Detail (freeze this before coding)

Use this as the source of truth if chat context resets.

#### JX-1 - Job-first draft flow

- **Status**: Completed on 2026-03-30.

- **Frontend**
  - Move linked client job picker to the first required control in `/jobs/start`.
  - Keep `No specific client job (manual)` as a required explicit choice (not implicit).
  - Auto-fill label/address/start when a linked job is selected.
- **Validation**
  - Block crew actions until a job mode is selected.
  - If linked job mode: prevent editing linked fields directly.
- **Done when**
  - Operator can start from job selection first and proceed without confusion.

#### JX-2 - Job status model + picker defaults

- **Status**: Completed on 2026-03-30.

- **Data model**
  - Normalize assignment/job lifecycle status to: `scheduled`, `late`, `completed`.
- **Picker behavior**
  - Default results: `scheduled + late`.
  - Advanced toggle enables `completed` jobs.
- **Done when**
  - Completed jobs are hidden by default and visible only when explicitly enabled.

#### JX-3 - Active run lifecycle (start/end)

- **Status**: Completed on 2026-03-30.

- **Backend/API**
  - Add run lifecycle operations: `start run`, `end run`.
  - End run auto-clocks out all remaining active crew on that run.
- **Frontend**
  - Replace schedule-only end logic with explicit runtime start/end controls.
  - Support multiple active runs simultaneously.
- **Guards**
  - Block selecting an employee already active in another run.
- **Done when**
  - One crew can end a run without blocking other crews from starting another run.

#### JX-4 - Manual mid-job crew clock-out

- **Status**: Completed on 2026-03-30.

- **Behavior**
  - Add per-employee `Clock out now` while run is active.
  - Optional reason note stored for audit/payroll context.
- **Synchronization**
  - Update hours, readiness, and history immediately after mid-run clock-out.
- **Done when**
  - Employee can leave early without ending the full job/run.

#### JX-5 - Continuity for completed jobs

- **Status**: Completed on 2026-03-30.

- **Advanced flow**
  - Allow reopening completed jobs only as `manual continuity`.
  - Continuity creates a new linked execution segment; original completed record stays intact.
- **Tracking**
  - Mark continuity reason/category so issue-return rates can be measured.
- **Done when**
  - Return visits are tracked separately but linked to original job lineage.

#### JX-6 - Cross-module sync + reporting integrity

- **Status**: Completed on 2026-03-30 (JX-6A + JX-6B + JX-6C).

- **Consistency checks**
  - JX-6A complete: Start Next Job now re-fetches canonical readiness/history/job-options after lifecycle mutations to eliminate optimistic drift.
  - JX-6B complete: Employees + Start Next Job now consume one shared lifecycle metric helper for on-time/late/continuity counts.
  - JX-6C complete: backend reporting endpoint now applies the same lifecycle rules for parity in server-generated analytics.
- **Analytics**
  - Lifecycle report API is now available at `GET /employees/reporting/lifecycle` with optional `from`, `to`, and `employeeIds` filters.
- **Done when**
  - Same action produces matching state everywhere in app + API.

#### JX-7 - UX/test/docs hardening

- **Status**: Completed on 2026-04-06 (JX-7A/JX-7B + final sweep).

- **UX**
  - Keep progressive disclosure, clear blockers, and explicit success/error messaging.
- **Tests**
  - Add unit tests for lifecycle transitions, mid-job clock-out, completed-job continuity, and guardrails.
  - Run full quality gates (lint + tests + build + server checks).
- **Docs**
  - Update `app-functionality.md`, `app-documentation.md`, and mark tracker rows completed with dates/notes.
- **Done when**
  - User can execute full flow with no ambiguous state and docs match shipped behavior.

#### JX-8 - Live job execution status sync

- **Status**: Completed on 2026-11-29.

- **Transitions**
  - Starting an assigned run sets its linked client job to `running` immediately and records the actual start time and crew.
  - A mid-run crew clock-out updates completed crew hours but leaves the client job `running` while any crew remains active.
  - Ending the run sets the linked job to `completed` with actual end time, total crew hours, and completion note.
- **Failure handling**
  - If saving the linked job state fails, restore the prior employee assignment and hours state so the operator can retry.
  - A completed linked job cannot be started again.
- **Done when**
  - Job board, client history, and stored execution state agree before and after refresh.
  - Tests cover a full run, multiple crew, early clock-out, and linked-state write failures.

#### JX-9 - Assign crew on job day

- **Status**: Completed on 2026-12-01.
- Accepted client jobs keep their calendar booking without reserving employees; jobs without a date remain in To schedule and cannot be dispatched.
- Start Next Job offers only accepted, dated, unfinished jobs. Open and not-proceeding opportunities cannot be linked to crew dispatch.
- At `Start now`, the server sets the actual start time, checks every selected employee is active and has no overlapping scheduled or active work, records history and clock-ins, and synchronizes the client job to In progress.
- Start-now persistence rolls back employee history/hours if the linked client execution update fails. `Schedule later` retains its planned-time behavior.
- **Acceptance examples**:
  - An accepted dated job with no crew appears in the picker and remains without employee history until dispatch.
  - An open or declined lead, accepted job without a date, or already running/finished client job cannot be dispatched.
  - Inactive employees, employees already running another job, and overlapping scheduled assignments block the operation; duplicate employee IDs are normalized.
  - A successful start records one common actual start time for the crew and marks the client job In progress; sync failure leaves no new crew assignment or clock-in.
- **Verification**: service tests cover filters, conflicts, atomic start, and rollback; focused Angular tests cover payload and feedback; Playwright verifies the accepted dated job from selection through live client execution.

### Historical broadcast requirements (delivery retired from product scope)

- No AI-generated campaign copy required for MVP; operators write templates manually.
- Personalization is merge-field based, not bot-generated, and must support per-client values.
- Operators can combine multiple customization modes in one campaign (segments + channel variants + individual overrides).
- Final message preview must show the exact rendered content for a selected client before send.
- SMS and email must both support unsubscribe behavior and automatic suppression enforcement.
- Default stack for MVP: Hostinger business email transport + Quo SMS API transport.
- Use safe sending defaults: queue, throttling, daily caps, retries, and explicit confirmation before send.
- MVP daily caps: `email <= 80/day`, `sms <= 200/day` until deliverability is validated.
- Role defaults: Owner can send/cancel; Manager can draft and request scheduling but cannot dispatch without Owner approval.
- Consent defaults (Canada): existing-customer implied window tracked from last paid service (24 months) and inquiry window tracked separately (6 months); expired records are excluded automatically.
- Unsubscribe defaults: email one-click + SMS STOP/START sync, with suppression applied immediately and fully honored within policy windows.
- Configure and verify SPF, DKIM, and DMARC before enabling production email broadcasts.
- Include one-click unsubscribe support for bulk email sends and honor unsubscribe requests within policy windows.
- Enforce provider guardrails in-app (Quo request-rate limits and mailbox/day send caps).

### CH Plan Detail (freeze this before coding)

Use this as the source of truth if chat context resets.

#### CH-0 - Scope + UX contract

- **Status**: Completed on 2026-04-22.
- Locked target: EcoCut-native Quo inbox replacement (conversation list, thread view, send/reply, contact sync hooks, client-aware header context).
- Locked UX requirement: use existing evergreen tokens/components so chats feel native to the current app shell.
- Locked deep-link requirement: selecting a client should auto-open that client's chat context.

#### CH-1 - Quo provider foundation

- **Status**: Completed on 2026-04-22.
- Added typed Quo chat client wrapper with retry/backoff + error categorization.
- Added provider health service and `GET /communications/chats/health` endpoint.
- Reused the same client in SMS transport to avoid duplicate Quo request logic.

#### CH-2 - Mirror persistence schema

- **Status**: Completed on 2026-04-23.
- Added durable SQLite mirror tables in `communications.db`:
  - `chat_conversations`
  - `chat_messages`
  - `chat_client_links` (`clientId <-> quoContactId`)
  - `chat_sync_cursors`
- Added idempotent upsert methods for conversation/message mirrors and restart-safe cursor persistence.
- Added mirror counters to `GET /communications/chats/health` for quick operational verification.

#### CH-3 - Pull sync engine

- **Status**: Completed on 2026-04-23.
- Implemented paginated sync loops for conversation + message mirrors with incremental watermark filtering and idempotent upserts.
- Added sync modes:
  - `incremental` (default)
  - `backfill` (ignores previous cursors)
  - `reset` (clears mirror tables/cursors, keeps client links, then re-syncs)
- Added manual recovery endpoint: `POST /communications/chats/sync`.

#### CH-4 - Webhook ingest pipeline

- **Status**: Completed on 2026-04-23.
- Added `POST /communications/chats/webhooks/quo` for chat message lifecycle events.
- Enforces HMAC signature validation when `QUO_WEBHOOK_SECRET` is configured.
- Persists raw webhook payload audits in `chat_webhook_events` and normalizes lifecycle updates into chat mirrors immediately.
- Deduplicates replayed webhook deliveries using provider event identity (`provider_event_id`).

#### CH-5 - Chats API surface

- **Status**: Completed on 2026-04-23.
- Added mirror-backed endpoints for:
  - `GET /communications/chats/conversations`
  - `GET /communications/chats/search`
  - `GET /communications/chats/conversations/:conversationId/messages`
  - `POST /communications/chats/conversations/:conversationId/read`
- Added server-side pagination + unread tracking with per-conversation read-state persistence (`chat_conversation_reads`).
- Kept frontend isolated from direct Quo calls (backend-only provider integration).

#### CH-6 - Client-contact sync

- **Status**: Completed on 2026-04-24.
- Added automatic Quo contact sync on entry create/update and client profile updates (best-effort, non-blocking for entry writes).
- Added explicit link-management endpoints:
  - `POST /communications/chats/clients/sync`
  - `GET /communications/chats/links`
  - `GET /communications/chats/links/:clientId`
  - `POST /communications/chats/links/:clientId`
  - `DELETE /communications/chats/links/:clientId`
- Added unlinked inbound queue + resolve flow:
  - `GET /communications/chats/conversations/unlinked`
  - `POST /communications/chats/conversations/:conversationId/resolve`
- Added safe link reassignment behavior so a Quo contact can move between canonical client IDs without duplicate-link deadlocks.

#### CH-7 - Home + route entry

- **Status**: Completed on 2026-04-24.
- Add `Chats` quick action card + `/communications/chats` route.
- Preserve existing home action-card hierarchy and keyboard flow.

#### CH-8 - Chats UI MVP

- **Status**: Completed on 2026-04-26.
- Desktop: split view (left conversation list, right active thread/composer).
- Mobile: stacked list->thread navigation.
- Include sending/delivered/failed states, unread markers, empty/error/loading states.
- Added provider/mirror summary cards, searchable conversation loading/error/empty states, unread clearing on read, and composer sent/failed feedback.

#### CH-8B - Manual sync UX

- **Status**: Completed on 2026-04-29.
- Added `Sync Quo chats` to the inbox controls and empty state.
- Calls the existing `POST /communications/chats/sync` mirror endpoint from the UI.
- Shows sync progress, success counts, and failure guidance, then refreshes provider/mirror counters and the conversation list.

#### CH-8C - Contact hydration + older chat paging

- **Status**: Completed on 2026-04-30.
- Manual `Sync Quo chats` now requests a larger backfill so older Quo threads can be imported instead of only the first recent batch.
- Sync hydrates conversation labels from Quo contacts by matching normalized participant phone numbers, then stores the contact id/name/email on the mirrored conversation payload.
- The Chats inbox now shows a `Load older conversations` action when the mirror has more conversations than the current page.

#### CH-8D - Quo sync diagnostics + visibility

- **Status**: Completed on 2026-05-07.
- **Goal**
  - Make sync results transparent so operators know exactly what was fetched, hydrated, skipped, or blocked.
- **Backend**
  - Extend manual sync response with diagnostics:
    - contacts scanned
    - contact pages fetched
    - conversations scanned/synced
    - messages scanned/synced
    - conversation names hydrated
    - whether more pages exist
    - sync started/completed timestamps
    - provider failure code/message when Quo rejects a request
  - Keep Quo contact requests capped at `50` per request and continue paging by `nextPageToken`.
- **Frontend**
  - Show the latest sync result near `Sync Quo chats`.
  - Use clear success/partial/error states:
    - "Synced X conversations, scanned Y contacts, updated Z names."
    - "More Quo pages are available. Load older conversations or run deep sync."
  - Keep current dark evergreen visual system and existing alert/button patterns.
- **Tests**
  - Cover successful sync diagnostics, partial/no-change sync, and provider failure messaging.
- **Done when**
  - A user can tell whether the app checked all available Quo pages or stopped because of a cap/error.
- **Delivered**
  - `POST /communications/chats/sync` reports contact scans/pages, matched phone numbers, hydrated conversation names, provider page availability, cursors, and mirror totals.
  - `/communications/chats` summarizes those diagnostics after manual sync and keeps provider error details visible when Quo rejects a request.

#### CH-8E - Local Quo contact cache + freshness

- **Status**: Completed on 2026-05-08.
- **Goal**
  - Stop relying on repeated blind full contact scans and make contact hydration durable.
- **Backend**
  - Add durable contact mirror/cache storage for Quo contacts:
    - Quo contact id
    - normalized phone numbers
    - display name
    - email
    - external EcoCut client id when present
    - last synced/seen timestamp
    - stale/deleted marker if Quo no longer returns it
  - Add contact sync cursor/status row separate from message/conversation cursors.
  - Upsert contact cache during normal chat sync and during explicit deep contact sync.
  - Hydrate chat conversations from the local contact cache first, then fall back to Quo page scans only when needed.
- **Frontend**
  - Add "contact cache" stats to sync diagnostics once backend exposes them.
  - Make stale/unmatched contact states visible without blocking normal chat usage.
- **Tests**
  - Cover cache upsert, phone normalization, stale detection, and conversation hydration from cache.
- **Done when**
  - Existing Quo names remain available after restart and new syncs do not need to rescan every contact unless requested.
- **Delivered**
  - Added durable `chat_quo_contacts` and `chat_quo_contact_phones` cache tables with lookup/stats helpers.
  - Chat sync hydrates names from the local contact cache first and only refreshes Quo contacts when the cache is stale/missing.
  - Full contact refreshes mark contacts missing from Quo as stale so deleted/removed contacts stop showing as valid cached matches.
  - Sync responses now expose contact-cache reuse/freshness stats so the Chats UI can explain whether it scanned Quo or reused local contact data.

#### CH-8F - EcoCut client -> Quo contact source of truth

- **Status**: Completed on 2026-05-08.
- **Goal**
  - When EcoCut client records change, Quo contact records should be created/updated automatically so chats stay named and linked.
- **Backend**
  - On client create/update:
    - create Quo contact if no linked contact exists
    - update Quo contact name/phone/email if linked contact exists
    - store the Quo contact id in the local cache/link table
  - Keep failures non-blocking for client save, but surface a retryable sync warning.
  - Avoid duplicate Quo contacts by matching normalized phone/email before creating a new one.
- **Frontend**
  - Surface a lightweight client contact sync status in client details when available.
  - Keep chat deep-link behavior ready for CH-9.
- **Tests**
  - Cover create/update/link/retry paths and duplicate-prevention rules.
- **Done when**
  - New EcoCut clients naturally appear in Quo/contact cache without requiring a manual full sync.
- **Delivered**
  - Entry create/update and client profile updates already call the chat contact sync service.
  - Contact sync now creates or updates the matching Quo contact, stores the client-contact link, and upserts the same contact into the local Quo contact cache.
  - Cached contact reconciliation means chat names can update from EcoCut client saves immediately instead of waiting for the next full Quo contact scan.

#### CH-9 - Client-aware thread context

- **Status**: Completed on 2026-05-08.
- **Delivered**
  - Client detail drawers expose an **Open chat** action that routes to `/communications/chats?clientId=...`.
  - Mirrored conversation summaries now include `linkedClientId` from the local chat/client link table.
  - Chats auto-opens the matching linked thread when a `clientId` query param is present.
  - Active chat threads show a client context card with name, address, total jobs, last job, next job, and a quick jump back to Client Book.

#### CH-10 - Guardrails (rate/cost/reliability)

- **Completed 2026-12-01.** The shared Quo client reserves and counts each HTTP attempt before sending, paces requests at 5/second below Quo's documented 10/second per-key limit, and retries remain inside the same limit.
- Monthly counts persist in `chat_quo_api_monthly_usage` by UTC month and include attempts, successful responses, failures, and 429 responses. Provider health and the Chats UI show usage.
- `QUO_API_MONTHLY_REQUEST_LIMIT` configures an optional request-count cap; `QUO_API_AUTO_PAUSE_AT_LIMIT=true` stops Quo API calls at that cap. Warnings appear at 75%, 90%, and 100%. No cap or auto-pause is active by default.
- This is a request-volume guardrail, not a dollar-cost meter. Chats has no outbound send action or send route; Broadcast is the only SMS send path. Quo API SMS currently costs $0.01 USD per US/Canada segment, with extra destination-specific international rates. The Broadcast estimate shows USD and accounts conservatively for Unicode and multi-part messages.

#### CH-11 - Test + rollout hardening

- **Status**: Completed on 2026-12-02.
- HTTP E2E coverage uses a temporary SQLite database and mocked providers. It verifies Quo history sync, client link/unlink, signed webhook validation and deduplication, readable mirrored messages, and the missing Chats send route. The existing approved-Broadcast E2E verifies the sole SMS send path with a mock transport.
- Unit tests verify 429 retries are counted per request attempt and provider health explains authentication failure, rate limiting, and outages without exposing low-level network errors.
- Playwright verifies cached conversations remain readable with actionable authentication, rate-limit, and outage guidance. The Chats header now describes its read-only behavior accurately.
- **Verification**: `npm run check:rollout` passed (frontend 628 tests, backend 16 suites / 151 tests, and server E2E 3 suites / 4 tests); `npm run test:e2e` passed (30 browser tests); `npm run typecheck:e2e` passed. Production build reports existing bundle/SCSS budget warnings.
- Live provider and staging checks were not run; use the [release checklist](release-checklist.md) before a real rollout. Automated provider tests use mocks and do not send Quo messages.

#### CH-12 - Documentation + runbook
- **Status**: Completed on 2026-12-02.
- Replaced the stale technical overview and Nest starter README with current setup and code maps; corrected the Chats catalog from planned send/reply to its shipped read-only behavior.
- Updated environment examples with the employee database path and current Quo API host; documented local SQLite and webhook configuration.
- Added a Quo Chats runbook for sync, request limits, webhook signature checks, failure recovery, and database backup/restore; linked it from architecture, release, and docs index pages.
- **Verification**: checked described routes, configuration names, database defaults, and npm commands against source/package scripts; Prettier and local-link checks passed; `git diff --check` passed. This docs-only branch did not rerun the application test suite.

## To Eventually Do

| Task | Owner | Notes                                                                                         |
| ---- | ----- | --------------------------------------------------------------------------------------------- |
| —    | —     | No deferred items right now; active remaining items are tracked in **In Progress / Backlog**. |

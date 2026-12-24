# Toolchain upgrade plan

SEC-3A · 2026-12-07

The merged baseline has 11 frontend audit findings (1 high, 10 moderate) and 19 moderate server findings. Production-only audits report zero in both workspaces. The full audit counts affected packages, including packages that inherit a finding from a dependency.

## Upgrade order

1. **Move CI to Node 24 LTS.** Use a supported 24.x release at or above 24.15 across the three CI jobs and document the Node/npm versions contributors should use. Keep the current app framework versions for this step. Prove clean installs in both workspaces, including the server’s native SQLite dependency, using the same npm version that writes the lockfiles. The current frontend and server CI jobs use Node 20, which has reached end of life. [Node.js release schedule](https://nodejs.org/en/about/previous-releases)
2. **Upgrade Angular and its build tools together.** The candidate uses Angular 22.3.2, CLI/build 22.3.0, Angular ESLint 22.8.0 and TypeScript 6.0.x in the frontend. Run Angular’s 21 → 22 migrations and review generated configuration changes. The lockfile probe removes the high-severity `tar` finding by dropping the old Angular CLI dependency chain. The two remaining findings come through `rimraf` → `glob` → `minimatch`. Rimraf 6.1.4 still requests Glob 14. Recheck for an upstream fix, or assess replacing the cleanup command with a small built-in Node script. Test cleanup with disposable paths because the current command includes a server data glob. [Angular compatibility](https://angular.dev/reference/versions) · [Angular update guide](https://angular.dev/update-guide)
3. **Investigate Jest separately while keeping Nest 11.** Jest is already on the latest published release checked, 30.5.2. Its coverage tooling still pulls `test-exclude`, `glob` and `minimatch`. Prefer a patched release within Jest 30 when available. If the chain remains, compare a narrowly scoped, temporary dependency override against replacing the test runner. An override must pass test discovery, TypeScript transformation, coverage and server E2E checks. Keep the current version if there is no verified improvement. [Jest 30 migration guide](https://jestjs.io/docs/upgrading-to-jest30)
4. **Revisit Nest 12 after Node has moved and the Jest path is clear.** Nest CLI 12.0.15 with schematics 12.0.17 requires TypeScript 6. The current `ts-jest` 29.4.6 excludes TypeScript 6, while 29.4.15 accepts it. The probe still reports a low finding through the CLI’s pinned `minimatch` and leaves the Jest findings. Recheck the CLI’s dependency versions before migrating. If moving the server to Nest 12, follow the migration guide and check the existing CommonJS build, app startup, configuration, and provider integrations under the new ESM packages. [NestJS migration guide](https://docs.nestjs.com/migration-guide)

## What was verified

### SEC-3B phase 1

CI and the root package manifest now pin Node 24.22.3 and npm 11.19.1. The frontend, server, staging-candidate and browser jobs use the same versions. Angular and server dependency upgrades remain separate follow-up changes. CI must pass clean installs and the server SQLite checks before this phase is complete.

The candidates were resolved from copies of the merged manifests and lockfiles with Node 24.22.3 and npm 10.9.9 using lockfile-only installs, with engine checking enabled and lifecycle scripts disabled.

| Candidate                                                                | Audit result       | Decision                                                          |
| ------------------------------------------------------------------------ | ------------------ | ----------------------------------------------------------------- |
| Angular 22 toolchain                                                     | 2 moderate, 0 high | First framework upgrade after Node CI alignment                   |
| Nest CLI/schematics 12 with TypeScript 6 and updated ts-jest, on Nest 11 | 18 moderate, 1 low | Defer the CLI change as an audit fix. It leaves 19 findings total |

These results verify package resolution and what npm audit reported on that date. Application behavior and production builds still need verification on the implementation branches.

## Checks before merging each implementation

- Run clean installs on the CI Node/npm versions. Compare full and production-only audits in both workspaces.
- Run frontend lint, unit tests and production build. Run server lint, unit/coverage and E2E suites, build, startup and SQLite storage checks.
- Run the Playwright typecheck and desktop/mobile suite. Keep each upgrade in a separate PR so it can be reverted independently.
- Record remaining findings with their dependency path and next review trigger. Recheck after upstream releases that change the affected ranges.

# AGENTS.md

Rules for AI coding agents (Devin, Claude Code, Codex, Copilot…) working on this repository.
Setup, build and test commands are in [.github/CONTRIBUTING.md](.github/CONTRIBUTING.md).

## Project

Nextcloud Calendar Mobile: an Expo SDK 57 / React Native 0.86 app for iOS and Android, a CalDAV client for Nextcloud.
Local-first: WatermelonDB (SQLite) and MMKV, an in-house CalDAV client (`src/services/nextcloud/caldav.ts`) and an in-house time grid.

## Priorities

1. Correctness of user data: sync, ICS, time zones.
2. Performance: JS thread, database writes, rendering.
3. Ergonomics of the existing screens.
4. New features, only after an issue agreed with the maintainers.

## Before writing code

- Reuse what exists. Search for an existing helper, hook or component before adding one. No new dependency for what a few lines can do.
- One concern per pull request. A fix does not carry refactors, audits or unrelated cleanups.
- Read the surrounding code and match its style. There is no linter.

## Code

- No explanatory comments. Names carry the meaning; the reasoning goes in the commit message.
- Descriptive identifiers (`event`, `dayIndex`), never single letters, tests included.
- No logging or instrumentation added "to measure first".
- Every UI string goes through i18n, and every new key is added to all locales in `src/locales/` (a parity test enforces it).
- Schema change: bump the version in `src/database/schema.ts`, add the step in `src/database/migrations.ts`, update `__tests__/database/migrations.test.ts`.
- `android/` and `ios/` are generated. Change `app.config.ts` or a config plugin, and commit the regenerated `android/app/src/main/AndroidManifest.xml` when it changes.
- A change in `modules/` (native code) needs a rebuild: say so in the pull request.

## Verify

- `yarn tsc --noEmit` and `yarn test` pass.
- Logic changes come with a test that fails without the change.
- UI changes are checked on a device or simulator, with a screenshot in the pull request.

## Commits and pull requests

- Target `dev`, never `main`.
- Subject in conventional form, imperative, at most 72 characters: `fix(sync): keep pending edits during a full sync`.
- Body: what was wrong and what changes, in a few lines. No test counts, no audit references, no headings.
- No AI attribution: no `Co-authored-by` bot trailer, no "Generated with" line.
- Pull request description: problem, change, how it was tested, in a few lines. Link the issue (`Fixes #123`).
- Do not open analysis, proposal or plan issues. Open an issue only for a problem a user can hit.

# SKILLS - AxisOps

## Purpose
This file captures project-specific skills, shortcuts, development habits, and gotchas for AI agents and contributors working on AxisOps.

## Core Development Skills
- Work with Expo + React Native in plain JavaScript. There is no TypeScript layer.
- Keep business logic in services or utilities when possible, then test it with Node's built-in test runner.
- Preserve the provider order in `App.js`: `SafeAreaProvider -> Screen -> SyncProvider -> AuthProvider -> EntityProvider -> NavigationContainer -> AuthStack`.
- Treat auth, entity scope, offline sync, and local persistence as coupled areas. A change in one usually needs review of the others.
- Use the existing helper APIs before adding abstractions: `appendEntityParam`, `secureStorage`, `outboxService`, `sessionStore`, `syncQueueService`, cache helpers, and network helpers.

## Automated Testing Skills
- Run the full automated routine with `npm test`.
- In this checkout on 2026-05-13, `npm test` fails before execution because `tests/runAutomatedTests.js` is missing; restore the `tests/` directory before relying on the automated routine.
- Use `npm run test:ci` for the same routine in CI mode.
- Add new automated tests as `tests/**/*.test.js`; the runner discovers them automatically.
- Use `node:test` and `node:assert/strict`.
- Require `tests/helpers/setupNodeEnv.js` before importing React Native source modules that use ESM syntax or native dependencies.
- Use the existing mocks in `tests/mocks/` for API, AsyncStorage, React Native, and offline checklist session store.
- Reset mocks in every `beforeEach`.
- Delete `require.cache` when testing a module that captures dependencies or state at import time.
- Prefer testing pure helpers and service processors over mounting large screens.
- For checklist sync changes, always test both the unit `/sync/push/*` path and the legacy fallback endpoint path.

## Sync and Offline Skills
- Keep `uuid`/`client_uuid` stable across retries. Use `src/utils/syncIdentifiers.js` when deriving API-facing UUIDs from local offline session IDs.
- Never delete queue rows before confirmed API success.
- Failed queue rows should stay persisted with updated attempts and error details.
- Use outbox status values exactly as modeled: `pending`, `sending`, `sent`, `error`.
- Use checklist status values exactly as modeled: `pending`, `syncing`, `synced`, `error`.
- Avoid duplicate queueing by respecting the sync-queue bypass behavior around outbox processors.
- When adding or wiring an outbox type, update processor registration, `SyncContext` process list, tests, and documentation together.
- RDA sync may depend on checklist sync. Preserve local session linkage and wait for server checklist IDs before opening dependent routes.
- RDA close sync uses a separate closing checklist session and waits for it when `requireChecklistId` is set; keep the route session and checklist session linkage intact.
- After an RDA close succeeds, resolve the route-only SQLite session; do not let the fallback checklist sync treat route sessions as checklist instances.
- RDA `/routes` open/close calls must use `multipart/form-data`, omit `contract_id`, and encode additional route fields with bracketed keys like `closing_additional_data[recebedor]`.
- RDA close/checklist/vehicle writes should propagate the resolved entity from current selection, route data, or local session via outbox meta so multipart helpers append `entity_id`.
- RDA local create reconciliation must replace temporary local IDs with server IDs to avoid duplicate route creation.
- Online checklist answers without a local SQLite session must not treat the server checklist ID as `localSessionId` or `clientChecklistId`; keep it in `payload.checklistId` so answers are still sent.
- Direct online checklist answer entries with `payload.checklistId` and no explicit local session reference must not hydrate from SQLite sessions by `serverChecklistId`; stale synced sessions can otherwise skip `POST /answers`.
- Online checklist creation responses should be normalized with `normalizeChecklistRecord(...)` before navigating to questions; preserve the server checklist ID, template, entity, and route mode so answer submissions can process immediately.
- Online checklist answer submissions still pass through `outboxService.enqueue` with `processImmediately: true`; verify the queued entry snapshot reaching the processor still contains `payload.answers`, `payload.checklistId`, and `meta.operation`.
- Checklist answers must be uploaded one by one with multipart `POST /answers` in both online and offline flows; do not use `/sync/push/checklist-answers` for app submissions.
- If any checklist answer is `NOT_OK` or `DAMAGED`, the app must also update the checklist instance with `PUT /checklists/{id}` and `{ status }` after answers are uploaded; include `entity_id` for scoped super admin flows. Do this in both the outbox processor and the SQLite offline sync routine.
- The checklist answers payload from the screen is authoritative when a local session has no persisted responses yet or only partially persisted responses; this avoids skipping API calls if async SQLite response saves lag behind the submit tap.
- When the outbox payload contains answers missing from SQLite, persist those payload-only answers before posting so later retry filtering can mark them `synced` and avoid duplicates.
- Checklist answer retries should send only locally pending/error responses; do not resend answers already marked `synced`.
- SQLite checklist sessions with stale outbox links should still be recoverable by the checklist sync routine once no active outbox entry remains.
- The SQLite checklist fallback sync must skip sessions referenced by active outbox entries and must not create a checklist when a session has no pending answers and no server checklist ID.
- Dashboard sync counters should use `src/utils/checklistSyncStats.js` and count only actionable checklist work; route-only RDA coordination sessions without answer work must not show as pending forms.
- `SyncContext` should process outbox entries before the SQLite fallback checklist routine so richer outbox operations get first chance to create/send dependent checklist and RDA work.
- SQLite schema migrations must be idempotent. For column additions, check `PRAGMA table_info(...)` first or tolerate `duplicate column name` so partially migrated devices can continue to `PRAGMA user_version` updates.
- Multipart replay with images still needs device/e2e validation; unit tests alone are not enough for that risk.

## Entity Scope Skills
- Super admin flows must not call scoped APIs without an entity selection.
- Use `appendEntityParam(...)` instead of manually appending `entity_id`.
- Cache and queue keys must stay entity-aware where the data is entity-specific.
- When reviewing admin screens, check whether the operation should be global or entity-scoped before changing request params.

## Auth and Storage Skills
- Use `src/utils/secureStorage.js` for auth-sensitive values.
- Do not store tokens or offline credentials directly in AsyncStorage.
- Offline auth uses stored profile data, offline credential hashes, biometric preferences, and an offline-use guard.
- Changing login or profile loading can affect offline resume, biometric auth, entity access, and sync revalidation.

## API and Network Skills
- The API base URL is configured in `src/api/api.js` via `EXPO_PUBLIC_API_BASE_URL`, defaulting to `http://10.0.2.2:8000/api`.
- Use the AxisOps UI palette for new screens and components: `#0F172A` dark background, `#2563EB` primary blue, `#22C55E` sync/status green, `#E2E8F0` light gray, and `#94A3B8` secondary text.
- Android emulator uses `10.0.2.2` for host machine localhost. Physical devices usually need a LAN IP or tunnel.
- Axios request interceptors attach the token. Response/offline interception can persist failed mutating requests into SQLite.
- Network availability should prefer NetInfo/expo-network helpers over `navigator.onLine` in native code.
- Use `api.json` as the local OpenAPI snapshot when checking endpoint contracts.

## React Native and Expo Skills
- Keep `react-native-reanimated/plugin` last in `babel.config.js`.
- Avoid adding packages until checking whether Expo SDK 54 already includes a suitable API.
- Prefer Expo-compatible libraries and verify native module availability before importing in Node tests.
- For UI changes, check small mobile widths and long Portuguese strings to avoid overflow.
- Large screen files exist. Keep edits local, and extract only when the touched flow benefits from it.

## Debugging Shortcuts
- If Node tests fail on imports, check `tests/helpers/setupNodeEnv.js` mappings first.
- If a test leaks state, reset AsyncStorage mock, API mock, and session store mock in `beforeEach`.
- If an outbox test behaves unexpectedly, inspect registered processors and stored queues via `outboxService.getState()`.
- If online checklist answers create a checklist but never call `/answers`, inspect `[Outbox] entry marked sending`, `[ChecklistOutbox] Flow: incoming-entry`, and `[api:request]` logs for the same `traceId`.
- If checklist sync repeats creation, verify that the local session preserved `serverChecklistId` and that `uuid`/`client_uuid` stayed stable.
- If RDA open runs too early, verify the dependent local session has a synced checklist id.
- If entity-specific data appears mixed, inspect cache keys and `appendEntityParam` usage.

## Common Change Checklists
- Sync/auth/offline change:
  - Run `npm test`.
  - Check entity scoping.
  - Check queue retention on failures.
  - Check idempotency headers and `uuid`/`client_uuid`.
  - Check offline resume side effects.
- New outbox processor:
  - Add schema/type support if needed.
  - Register the processor.
  - Add it to `SyncContext` processing if it should run by default.
  - Add tests for success, temporary failure, fatal failure, and dependency waits.
  - Update `AGENTS.md` and this file.
- New API flow:
  - Confirm endpoint contract in `api.json`.
  - Add token/entity handling.
  - Decide online-only, cached, outbox, or sync_queue behavior.
  - Add focused tests around the service/helper layer.

## Current High-Value Next Skills to Apply
- Add full `SyncContext` integration tests with outbox plus SQLite sync queue.
- Externalize API base URL without breaking Android emulator defaults.
- Add device/e2e checks for multipart offline replay.
- Split large screens only when already changing that feature area.

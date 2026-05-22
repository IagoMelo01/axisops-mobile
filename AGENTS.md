# AGENTS Guide - AxisOps

## Purpose
This file is the persistent handoff for AI agents and contributors working on AxisOps. It records the project architecture, operational rules, testing routine, known risks, and invariants that must be preserved during future work.

## Project Snapshot (as of 2026-05-13)
- Project name: `AxisOps` (`axisops-mobile` in `package.json`).
- Repository: generic/open-source AxisOps mobile app.
- App version: `1.0.0` in `app.json`.
- Package version: `1.0.0` in `package.json`.
- Expo SDK: `~54.0.0`.
- React Native: `0.81.5`.
- React: `19.1.0`.
- Runtime language: JavaScript, no TypeScript.
- Local Node version observed: `20.19.5`.
- Local npm version observed: `10.8.2`.
- Automated test entrypoint: `npm test`.
- CI entrypoint: `npm run test:ci`.
- CI workflow: `.github/workflows/automated-tests.yml`.
- Latest automated test status: previous handoff reported `49 passed, 0 failed` with `npm test` on 2026-05-13.
- Current workspace note from 2026-05-13: the `tests/` directory is absent in this checkout, so `npm test` fails before running with `MODULE_NOT_FOUND` for `tests/runAutomatedTests.js`.

## Stack and Main Libraries
- Framework: Expo + React Native.
- Navigation: `@react-navigation/native`, `@react-navigation/native-stack`.
- Networking: `axios`.
- Secure/session storage: `expo-secure-store` through `src/utils/secureStorage.js`, with fallback to `@react-native-async-storage/async-storage`.
- Queue/cache storage: `@react-native-async-storage/async-storage`.
- Offline relational storage: `expo-sqlite`, database `axisops-offline.db`.
- Connectivity: `@react-native-community/netinfo` when available, with `expo-network` fallback.
- Biometric auth: `expo-local-authentication`.
- Media capture/manipulation: `expo-image-picker`, `expo-image-manipulator`.
- UI support: `react-native-gesture-handler`, `react-native-reanimated`, `react-native-safe-area-context`, `react-native-screens`.

## Commands
- Install dependencies: `npm install`.
- Start Expo dev server: `npm start`.
- Run Android: `npm run android`.
- Run iOS: `npm run ios`.
- Run web dev: `npm run web`.
- Run automated tests locally: `npm test`.
- Run the same suite for CI: `npm run test:ci`.
- Run unit tests alias: `npm run test:unit`.

## Automated Test Routine
- Test runner script: `tests/runAutomatedTests.js`.
- The runner discovers every `tests/**/*.test.js` file, prints the discovered files, sets `NODE_ENV=test` and `TZ=UTC`, and executes Node's built-in test runner with explicit file paths.
- No additional package dependency is required for the automated test routine.
- The GitHub Actions workflow runs `npm ci` followed by `npm run test:ci` on pushes to `main`, pull requests, and manual dispatches.
- Current test style uses `node:test` plus `node:assert/strict`.
- `tests/helpers/setupNodeEnv.js` transpiles source files with Babel for Node tests and redirects React Native, AsyncStorage, offline checklist session store, and API imports to local mocks.
- Every sync/auth/offline change must be validated with `npm test` before handoff.

## Current Automated Coverage
- Latest successful execution reported on 2026-05-13: `49` tests passed, `0` failed.
- Current checkout cannot run the automated suite until the missing `tests/` directory is restored.
- `tests/networkState.test.js`: core network state detection and transitions.
- `tests/apiResponse.test.js`: defensive API response unwrapping and API error messages.
- `tests/checklistResponse.test.js`: checklist response normalization for direct, nested `data`, keyed `checklist`, and fallback template/entity shapes.
- `tests/checklistSyncStats.test.js`: dashboard checklist sync counter behavior, including route-only RDA coordination session filtering.
- `tests/databaseMigrations.test.js`: idempotent SQLite schema migration behavior for partially migrated devices.
- `tests/entityUtils.test.js`: robust entity id normalization and entity matching.
- `tests/syncAlerts.test.js`: sync alert status and copy formatting.
- `tests/offlineChecklistsSyncRoutine.test.js`: offline checklist retry behavior, partial failure handling, checklist id reuse, stale outbox-link recovery, active outbox reference protection, and RDA route-only session guards.
- `tests/outboxProcessors.test.js`: expense, checklist, and RDA outbox processor behavior, including unit `/sync/push/*` create endpoints, online checklist answers without a local SQLite session, immediate outbox processing for online `/answers`, one-by-one `/answers` uploads, status propagation to checklist instances for `NOT_OK`/`DAMAGED`, partial SQLite response persistence coverage, unsaved-response race coverage, valid UUID identifiers, RDA route/checklist dependencies, RDA close entity propagation, and legacy fallback paths.
- `tests/rdaService.test.js`: RDA local pending create reconciliation with server IDs.

## Configuration Notes
- API client: `src/api/api.js`.
- API base URL comes from `EXPO_PUBLIC_API_BASE_URL`, defaulting to `http://10.0.2.2:8000/api` for Android emulator local backend.
- Storage file URL base comes from `EXPO_PUBLIC_STORAGE_BASE_URL`, defaulting to the API host plus `/storage`.
- Authentication token is attached by an Axios request interceptor from secure storage.
- Current app display name: `AxisOps`.
- Current UI palette: dark background `#0F172A`, primary blue `#2563EB`, sync/status green `#22C55E`, light gray `#E2E8F0`, secondary text `#94A3B8`.
- Expo `newArchEnabled` is `true`.
- Expo plugins enabled: `expo-image-picker`, `expo-sqlite`.
- Preserve `react-native-reanimated/plugin` as the last plugin in `babel.config.js`.

## High-Level Architecture
- App root: `App.js`.
- Provider order: `SafeAreaProvider -> Screen -> SyncProvider -> AuthProvider -> EntityProvider -> NavigationContainer -> AuthStack`.
- Auth and selected entity drive route availability and scoped API queries.
- Offline-first behavior is centered on:
  - `sessionStore` for SQLite-backed checklist session state.
  - `outboxService` for AsyncStorage-backed typed queues and processors.
  - `syncQueueService` for SQLite-backed replay of failed mutating HTTP requests.
  - `syncReferenceData` for reference cache sync by entity.

## Project Structure
- `App.js`, `index.js`: app bootstrap.
- `app.json`, `eas.json`, `babel.config.js`, `metro.config.js`: runtime/build configuration.
- `src/api/api.js`: Axios client, storage URL base exports, and auth interceptor.
- `src/components/`: shared UI and sync widgets.
- `src/contexts/`: auth, entity, and sync providers.
- `src/navigation/AuthStack.js`: route tree and screen gating.
- `src/screens/`: authentication, dashboard, checklist, RDA, fuel, expense, admin CRUD, and profile screens.
- `src/services/cache/`: AsyncStorage cache helpers and scoped keys.
- `src/services/network/`: NetInfo/expo-network adapter and backend health verification.
- `src/services/offlineChecklists/`: checklist session store and sync routines.
- `src/services/offlineData/`: reference data sync by entity.
- `src/services/outbox/`: queue schema, storage, service, processor registration, and processors.
- `src/services/rda/`: API repository, local repository, and RDA service abstraction.
- `src/services/storage/`: SQLite init and migrations.
- `src/services/syncQueue/`: SQLite sync queue service.
- `src/utils/`: entity scoping, secure storage, credentials, network state, sync alerts, checklist sync stats, contract fields, and fuel helpers.
- `tests/`: automated tests, Node environment setup, and mocks.
- `docs/`: offline sync design and manual test plans.
- `docs/checklist_sync_flow.md`: Mermaid diagrams for checklist standalone, offline checklist, and RDA closing checklist flows, plus expected diagnostic logs.
- `SKILLS.md`: practical development notes, troubleshooting, and project-specific techniques for agents.

## Main Functional Areas
- Auth: online login via `/login` and `/profile`; offline resume through biometrics and password hash verification; one offline resume cycle until revalidation.
- Entity-aware behavior: super admin users require entity selection for scoped operations.
- Checklist: online and offline creation/answer flows, SQLite session persistence, dashboard sync counters for actionable checklist work, unit `/sync/push/checklists` creation path, and one-by-one multipart `/answers` uploads for checklist responses.
- RDA: `RDAService` coordinates API/local repositories and can queue open/close flows through outbox paths.
- Fuel and expense: UI can enqueue offline submissions; processors exist under `src/services/outbox/processors/`.
- Admin: CRUD panels for users, cities, contracts, entities, companies, checklists, and vehicles.

## Offline and Sync Design
- Secure/session keys:
  - `token`, `profile`, `offline-used`, `offline-credentials`.
  - `biometric-pref`, `biometric-credentials`.
- Outbox AsyncStorage key: `@axisops/outbox`.
- Cache AsyncStorage prefix: `@axisops/cache:*`.
- Checklist storage migration key: `@axisops/offline-checklists/sessions`.
- SQLite DB: `axisops-offline.db`.
- SQLite tables: `rdas`, `checklists`, `checklist_answers`, `sync_queue`.
- Checklist sync statuses: `pending`, `syncing`, `synced`, `error`.
- Outbox statuses: `pending`, `sending`, `sent`, `error`.
- Outbox types defined: `fuel`, `expense`, `checklist`, `rda`, `authRevalidation`.

## Sync Queue Contract
- Table schema:
  - `id TEXT PRIMARY KEY NOT NULL`.
  - `payload TEXT NOT NULL`.
  - `endpoint TEXT NOT NULL`.
  - `method TEXT NOT NULL`.
  - `status TEXT NOT NULL DEFAULT 'pending'`.
  - `created_at TEXT NOT NULL`.
  - `updated_at TEXT NOT NULL`.
  - `idempotency_key TEXT`.
  - `attempts INTEGER NOT NULL DEFAULT 0`.
  - `last_error TEXT`.
- Failed mutating Axios requests are queued when the device is offline.
- Replay is FIFO, sequential, and idempotency-aware.
- Queue rows must be removed only after confirmed API success.
- On replay failure, rows stay persisted and are marked `failed` with attempts/error details.
- Existing outbox processors run under sync-queue bypass to avoid duplicate queueing.

## Current Runtime Wiring Reality
- Runtime processors registered by default in `registerProcessors.js`: `fuel`, `expense`, `checklist`, `rda`, `authRevalidation`.
- `SyncContext` processes `fuel`, `expense`, `checklist`, `rda`, and `authRevalidation` outbox types.
- `SyncContext` triggers processing when either outbox queues or SQLite-backed checklist sessions report pending/error work.
- `SyncContext` processes outbox entries before the SQLite offline checklist fallback routine; the fallback must not create checklist instances for sessions still referenced by active outbox entries.
- Online checklist answer submissions go through `outboxService.enqueue(..., { processImmediately: true })`; the outbox must pass the full queued entry snapshot to the checklist processor so `/answers` posts are sent immediately.
- After checklist answers are sent, any `NOT_OK` or `DAMAGED` answer must update the checklist instance with `PUT /checklists/{id}` and payload `{ status }`; `entity_id` is included when the flow is entity-scoped. The same rule is enforced in the SQLite offline sync routine.
- `rda` close processing waits for the required closing checklist before updating the route.
- RDA route-only sessions stored in SQLite are not checklist sync candidates. After route close succeeds, keep the route session resolved so the fallback checklist sync cannot create an empty ghost checklist.
- If changing outbox types, update schema, processor registration, `SyncContext` process list, tests, and docs together.

## Operational Rules for Agents
- Preserve entity scoping. For super admin flows, use `appendEntityParam(...)` and enforce selected entity where required.
- Do not break offline identifiers. Keep local session IDs stable, and use `src/utils/syncIdentifiers.js` to derive valid stable UUIDs for `uuid`/`client_uuid` sent to checklist sync APIs.
- Do not remove sync queue or outbox entries before confirmed API acknowledgement.
- Keep SQLite migrations idempotent. Do not add raw `ALTER TABLE ... ADD COLUMN` steps without checking existing columns or tolerating duplicate-column errors.
- Use session status transitions consistently: `pending`, `syncing`, `synced`, `error`.
- Keep auth secrets behind `secureStorage`; do not write auth secrets directly to AsyncStorage.
- Validate checklist changes against both unit `/sync/push/*` and legacy fallback endpoint paths.
- For online checklist answers, keep direct `payload.checklistId` submissions independent from stale SQLite sessions unless the outbox entry has explicit local session linkage.
- For RDA route open/close, keep `/routes` calls as `multipart/form-data`, omit `contract_id` so the API infers it from the vehicle, and send route additional fields with bracketed form keys such as `closing_additional_data[recebedor]`.
- Reset mocks in tests with `beforeEach` and delete `require.cache` when testing modules with import-time state.
- Avoid broad rewrites of large screen files unless the feature requires it.
- Prefer small services/helpers for reusable business logic, then test those with Node tests.
- Do not introduce new dependencies unless the existing Expo/React Native/Node toolchain is insufficient.
- Update `AGENTS.md` and `SKILLS.md` after meaningful architecture, sync, testing, or process changes.

## Known Risks and Technical Debt
- API base URL is hardcoded for Android emulator local backend.
- `RDAService` connectivity fallback relies on `navigator.onLine`, which is weak for native environments.
- Several screen files are large and risky to change broadly.
- Device/e2e validation is still needed for queued `multipart/form-data` replay with images on Android/iOS.
- Integration coverage is still missing for a full `SyncContext` cycle that includes outbox plus `sync_queue`.

## Suggested Next Milestones
- Add integration tests for full `SyncContext` queue processing.
- Externalize API base URL to environment-based configuration.
- Add e2e/device validation for multipart offline replay.
- Split oversized screens gradually into hooks/components when touching those flows.

## Quick Start for New Agents
- Read first:
  - `src/contexts/AuthContext.js`.
  - `src/contexts/SyncContext.js`.
  - `src/services/offlineChecklists/sessionStore.js`.
  - `src/services/outbox/outboxService.js`.
  - `src/services/outbox/registerProcessors.js`.
  - `src/services/syncQueue/syncQueueService.js`.
  - `src/services/offlineData/syncReferenceData.js`.
- Then run `npm test`.
- Before final handoff, validate the change against entity scoping, offline resume behavior, queue status transitions, and checklist fallback sync behavior.

---
This file must stay current after relevant architectural, testing, or process changes.

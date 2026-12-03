# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

AEGIS (Application for Exploration Geospatial Integration and Scheduling) is a full-stack web application for planning, training, and executing lunar surface EVA (Extra-Vehicular Activity) missions. It provides a collaborative GIS interface with real-time multi-user editing.

## Commands

```bash
# Local development (starts Vite + API concurrently)
npm run dev

# Frontend only
npm run vite:dev

# Backend only (with hot reload)
npm run api:dev

# Start required Docker services (PostgreSQL)
npm run docker:services

# Build everything
npm run build

# Lint (ESLint + StyleLint)
npm run lint
npm run lint:fix

# Unit tests (Vitest)
npm run test:vitest

# Component/DOM and client workflow tests (Vitest browser mode)
npm run test:vitest:browser

# Client workflows with in-memory missions
npm run test:vitest:browser:behavior

# Standard checks (lint + tsc + build + Vitest suites)
npm run test:all

# Full E2E regression suite (all configured Playwright projects)
npm run test:playwright

# Database migrations
npm run migration:up
npm run migration:down
npm run migration:fresh   # drop + recreate + seed

# Seed existing DB
npm run seed
```

## Migration Immutability

Never modify the runtime logic, version, name, or data transformations of an existing migration. This applies to both Automerge and database migrations. Put every schema or data change in a new migration.

When shared types change, use migration-local historical types to preserve the old migration's original input and output shapes. Only type declarations and type annotations may be adjusted for compatibility; do not add new fields, defaults, or transformations to an old migration to satisfy current types. Keep these type-only edits minimal and avoid reformatting the migration body.

### New Automerge Migrations and the History-Compaction Schema

The history-compaction migration (`Migration20261028000000`, `clear-document-history`) validates each document with `missionValidator` from `src/utils/validateSchemaServer.ts` before it replaces the document. That validator accepts either the current mission schema or a legacy schema built from it. Documents reach the compaction migration before any later migration has run, so the legacy schema must accept the document shape that every later migration expects as input. Otherwise, legacy documents fail with `Cannot replace invalid mission <id>: ...` during deployment.

When a new Automerge migration changes the mission schema (adds, removes, renames, or retypes a field on the mission or any entity in it):

1. **Update the legacy schema** in `validateSchemaServer.ts`, in the same change, with a comment naming the migration:
   - **Added required field**: remove it from the relevant `required` list (`makeFieldsOptional`).
   - **Removed field**: add it back to the relevant `properties` with its old type.
   - **Renamed or retyped field**: do both of the above.
   - Shared entity schemas are under `legacyDefinitions` (for example `Eva`, `Station`, `POI`, `PosEntry`). Rex and preset schemas are inline under `legacyMissionSchema.properties.rexes` / `.presets` `.additionalProperties`. Never edit `missionSchema` itself; the current branch must stay exact.
2. **Extend the test** `runs after schema migrations and passes replacement handles to later migrations and release` in `src/tests/vitest/server/automerge/migrationClearHistory.test.ts`:
   - Add the new migration to `schemaMigrations` (and move the filter's upper bound and the `edit-replacement` version past it).
   - Put the field into its pre-migration state in the test's legacy setup. The documents are built with current `generateBlank*` helpers, so they already have the new shape; without this step the test passes even when the legacy schema is wrong.
   - Assert the migrated result and update the expected history length.
3. Regenerate the schema before running the test (`npm run schema:create:mission`); `.local/schemas/mission.json` is generated from the types and is not rebuilt by Vitest.

`currentMissionValidator` (current schema only) is the check `migrateDocuments` runs after all migrations; do not loosen it.

## Database Models

Every persistent application table must have its own matching `.model.ts` file in `src/server/database/models/`, including tables created with raw SQL in manual migrations. Define the entity schema and class, add the schema to `allSchemas`, and export the class from `_allModels.ts` in dependency order.

When creating or changing a table, update its model in the same change. Match the table and column names, types, nullability, defaults, primary keys, foreign keys, unique constraints, and indexes. Check for an existing model before adding one, and keep migration-local historical schemas in `_legacyModels.ts` separate from current models.

Framework-owned tables such as `mikro_orm_migrations` are managed by the framework and must not have application models or application migrations. MikroORM handles its migration table automatically. The application-owned `automerge_migration_db` table does require a registered model. Temporary tables and implicit ORM join tables do not need separate model files.

Verify entity discovery and schema generation after model changes. Adding a model for an existing table should not generate schema changes when the model matches the database. Preserve migration immutability when fixing missing or outdated models.

## Comments

Keep comments short. Write comments that explain what the code does or why — never comments that narrate what wasn't done, what a previous approach was, or what you chose not to do. Delete such notes rather than adding them.

Write a comment that describes a top-level or exported declaration (function, const, class, type, interface, type/interface property, class member, top-level object key) as a `/** */` JSDoc comment so it shows in editor hover. Use `//` for comments inside function bodies, section headers over a group of items, and directives (`eslint-disable`, `@ts-expect-error`). In a JSDoc comment, do not start a line with `@` unless it is a JSDoc tag; wrap package names such as `` `@emss/logger` `` in backticks.

## After Code Changes

During development, format changed files with the root `.prettierrc.json` and run targeted lint checks and tests appropriate to the changes:

```bash
./node_modules/.bin/prettier --config .prettierrc.json --write <changed-files>
```

Run `npm run test:all` before committing, opening or updating a merge request, or preparing changes for merge or release, and whenever explicitly requested. It is not required after every edit or batch of changes. The full check runs lint (JS/TS + CSS), tsc, build, vitest, and vitest:browser in sequence. Its API build recreates the output directory watched by the dev server, which restarts the API and forces open tabs to reload, interrupting HMR.

Fix failures in the required checks before committing or handing changes off for review. Include lint checks for changed code during development; this project has non-standard CSS and JS/TS lint rules. If lint fails, read the error output carefully and fix exactly what it reports rather than guessing at the rule.

## Writing Tests: Fixtures and Runner Choice

When creating a new feature branch, include companion tests for the new or changed functionality in the same branch and MR. Cover user-facing behavior and client workflows with Vitest Browser Mode using the existing fixtures, and assert meaningful feature outcomes, validation, cancellation and state transitions. Add focused Playwright tests when the behavior requires a real server or integration boundary, following the runner guidance below. Keep these tests alongside the implementation as the feature evolves.

Choose the lowest test layer that exercises the contract. Use node Vitest for pure operations, calculations and server handlers. Use Vitest Browser Mode for component behavior and single-client workflows requiring real DOM, focus/keyboard behavior, canvas, layouts or OpenLayers. Do not add a full-stack Playwright test merely because a feature has a UI.

For mission/dashboard workflows, reuse `test` and `expect` from `src/tests/vitest-browser/behavior/missionHarness.tsx`; read its [fixture guide](src/tests/vitest-browser/behavior/README.md) first. It mounts the real pages, Redux store, Automerge documents, hydration and map. Arrange data with `mission.change`, exercise behavior through actual controls, and assert independent results with `mission.read` and native Vitest locators. Use `mission.open()` / `mission.openDashboard()` for remounts, `requestHandlers` for explicit HTTP fixtures, `mission.captureDownload()` for generated Blob/filename assertions, and the existing pointer helpers for real map gestures. Reuse the shared mission/entity seeds instead of creating another app harness, mocked store, document singleton or copy of the fixture data.

Use the existing smaller React harness and component fixtures for isolated component tests. Keep transport stubs explicit; unexpected HTTP requests and native dialogs must fail. Do not mock the operation or calculation being tested. Preserve meaningful validation, Save/Cancel, identity, ownership and relationship assertions.

Use Playwright when the assertion requires the real server boundary: authentication or persisted permissions, REST contracts, database/file persistence after a fresh load or restart, socket/Automerge synchronization and recovery, genuinely concurrent browser UIs, actual browser/filesystem downloads, or served raster/HTTP assets. Import its isolated `test` and `expect` from `src/tests/playwright/fixtures/behavioralTest.ts`, and follow the [Playwright fixture guide](src/tests/playwright/README.md). Never depend on pre-existing mission IDs or duplicate its setup/cleanup.

For mixed features, put validation and input/value matrices in Vitest Browser Mode and keep a thin Playwright integration check for the relevant server/peer/download boundary. A remount checks UI rehydration from the same in-memory document; it does not prove server persistence or multi-client convergence. A second UI is necessary only when the contract asserts live peer behavior or concurrency; a passive fresh reader can usually be a remount. Browser parity can run in Vitest's Firefox/WebKit projects; keep selected full-stack parity in Playwright. When migrating tests, move their assertions rather than deleting coverage, and retain each real integration boundary.

CI uses six Chromium browser coverage shards (`test-vitest:browser:chromium`) with one worker each plus an independent single-worker Firefox/WebKit job (`test-vitest:browser:nonChromium`) that runs a smaller set of the Chromium tests targeted at workflows most likely to behave differently across engines. Coverage blobs from all six browser and three node shards merge into one report. Each browser shard and the Firefox/WebKit job publishes its own JUnit report; V8 coverage requires Chromium. The full Playwright suite runs automatically in four shards in a non-blocking child pipeline on every commit pipeline. Keep shard counts, artifact names, deployment gates and the validation instructions synchronized when changing this layout.

For runner-layout changes, follow the [CI layout](docs/testing/ci-layout.md). Keep versioned testing documentation focused on reusable guidance. Store test-run logs, generated reports, benchmark results and dated scenario ledgers in CI artifacts or ignored local files; summarize validation and assertion mappings in the MR description.

## Logging

Log through `clientLogger` (`utils/logging/clientLogger`) in browser code and `serverLogger` (`utils/logging/serverLogger`) in server code; both wrap `ConsoleLogger`.

- **Every `logId` must be unique across the project** so a log entry in the logging server traces back to exactly one call site. The custom ESLint rule `aegis-logging/unique-log-id` (defined inline in `eslint.config.mjs`) enforces this for every `serverLogger` / `clientLogger` / `ConsoleLogger` / `rawServerLogger` call outside `src/tests/**`. The first argument must be an object literal and `logId` must be a string literal (no variables or template substitutions, no string-only shorthand). Uniqueness is checked across all files linted in one ESLint process, so `npm run lint` catches cross-file duplicates; an editor only compares against files it has already linted.
- **Format:** `<category>:<function or handler>:<verbose camelCase description of the event>`, e.g. `socket-maestro-v2:sendMDAU:rejectedPayloadFailedSchemaValidation`. The first segment is the area of code (`server`, `automerge-migration`, `thunk-eva`, `socket-dust-v1`, ...), so you can still filter by area with a prefix query.
- **`serverLogger.apiRoute()`** requires a `logId` in the form `api-route:<routeName>:<HTTP METHOD>:<description>`, e.g. `api-route:appUsers:GET:unauthorizedRequest`.
- **Maestro v2 socket connection logs:** the `/maestro/v2` namespace logs every connection (`socket-maestro-v2:connection:maestroClientConnectedOrReconnected`, with `connectionStateRecovered` = Socket.IO's `socket.recovered`) and every disconnect, as `info` for client- or server-requested reasons and `warning` for lost connections (ping timeout, transport close/error). The disconnect log includes the Socket.IO `reason`, `description`, Maestro name, and joined mission ids. Connection state recovery is not enabled on the Socket.IO server, so `socket.recovered` is currently always `false`, and a reconnecting client arrives as a new socket id.
- **Main-thread stall diagnostics** (`startMainThreadStallDiagnostics` in `src/server/express/server.ts`): Socket.IO (5 s ping interval / 5 s timeout) and the Automerge websocket keepalive (5 s) drop every client when the main thread blocks for roughly 5–10 s. To find what blocked it:
  - `server:mainThreadStallMonitor:mainThreadBlockedLongEnoughToRiskDroppingSockets` (warning): a 250 ms timer fired more than 1 s late. Includes the stall length, the slowest Automerge operations and GC pauses in the 5 s before it, peer and socket counts, and memory.
  - `server:automergeDocMetrics:slowAutomergeOperationOnMainThread` (notice, ≥ 250 ms) and `...:automergeOperationBlockedMainThreadForOverOneSecond` (warning, ≥ 1 s): one `repo.on("doc-metrics")` event (`doc-loaded`, `doc-saved`, `doc-compacted`, `generate-sync-message`, `receive-sync-message`) with mission id and peer id. At most 30 are logged per minute; the per-minute summary reports how many were suppressed (`slowAutomergeOperationLogsSuppressed`).
  - `server:garbageCollectionObserver:longGarbageCollectionPauseOnMainThread` (warning, ≥ 500 ms).
  - `server:automergeDocMetrics:automergeUsedSignificantMainThreadTimeInOneMinute` (notice): Automerge operations used ≥ 2 s of main-thread time in a minute, with per-type counts, totals, and maximums.

## Dev Server CI Jobs

Dev server runner tags, sudo password variables, environments and resource groups come from the `.<server>-deploy` / `.<server>-access` templates in `emss/gitlab-templates` (`/jobs/emss-shared-dev.gitlab-ci.yml`). Both includes of that project (root `.gitlab-ci.yml` and `run-on-commits.gitlab-ci.yml`) must use the same `ref`. Each dev server has `deploy:<server>`, `z:db-import:<server>`, `z:db-export:<server>`, `z:logs:<server>`, `z:restart-containers:<server>`, `setup-load-test:<server>` and `run-load-test:<server>` jobs. Servers on `fit.nasa.gov` are `<server>-emss-dev.fit.nasa.gov`; the AWS EC2 servers (tin, uranium, xenon, zinc) are `<server>.xi-emss.jsc.nasa.gov`. Load-test jobs take the full host in `SERVER_HOST`. The AWS `.<server>-deploy` templates (from `2.11.0`) set `allow_failure: exit_codes: [35]`, which replaces the `allow_failure: true` default for manual jobs and leaves the pipeline blocked, so the `deploy`, `z:db-import` and `setup-load-test` jobs for those servers set `allow_failure: true`.

## Before Finishing a Merge Request

Run affected tests in their appropriate runner locally during development. Every pipeline runs the full Playwright suite automatically. Keep the MR in Draft until all four Playwright shards, all six `test-vitest:browser:chromium` shards, `test-vitest:browser:nonChromium` and the other required checks pass for the latest MR commit:

1. Run the standard checks above.
2. Review changed functionality and relevant state boundaries against the actual Vitest browser and Playwright fixtures and assertions using the [AI-assisted functionality audit](docs/testing/README.md). Update affected tests and record the reviewed scope, source evidence, unresolved expectations and remaining gaps in the MR description. Both browser suites form the executable scenario baseline; a passing test count does not establish functional completeness. Prefer the [mission browser harness](src/tests/vitest-browser/behavior/README.md) for client workflows. Keep real authentication, sockets, persistence, multiple UI clients, downloads, recovery and selected cross-browser parity in Playwright.
3. Push the final changes. That commit's pipeline runs `test-playwright:start` automatically, which triggers a child pipeline with all four `test-playwright` shards, covering the full configured suite: authentication setup, Chromium regression tests, and Firefox/WebKit smoke and selected parity workflows. Wait for every shard, the automatic `test-vitest:browser:chromium` and `test-vitest:browser:nonChromium` jobs and the rest of the required pipeline to pass before marking the MR Ready.
4. Record the tested commit, successful CI pipeline link, and any retries or skipped tests in the MR description. Check the full Playwright suite checkbox only after all four shards pass. Investigate failures and retries; do not present a partial or filtered run as full regression validation.

A duplicate full local Playwright run is optional; use `npm run test:playwright` without filters or sharding when needed for diagnosis. `npm run test:all` does not run Playwright. Full Playwright execution runs on every push. Any new commit after validation invalidates the checkbox: return the MR to Draft and wait for all four Playwright shards to pass on the updated candidate. Refresh validation after incorporating target-branch changes as well.

`test-playwright:start` is a trigger job in every commit pipeline. It waits for `install-browser-dependencies`, `docker:build:apiv1`, `make-dotenv:test` and `z:db-export:prod`, then starts a child pipeline from `.gitlab/run-playwright.gitlab-ci.yml` that runs the four shards using those jobs' artifacts from the parent pipeline. The trigger has no `trigger:strategy`, so it succeeds as soon as the child pipeline is created, and `allow_failure: true` keeps a failed trigger from failing the parent. Playwright failures therefore never fail the parent pipeline or block a "pipelines must succeed" merge check; check the downstream Playwright pipeline's own status in the MR. Require all four shards to pass before marking an MR Ready and use the [MR template](.gitlab/merge_request_templates/Default.md) to record the evidence.

## Map / OpenLayers

Any prompt that mentions "map", "OpenLayers", "OL", "ol", tiles, markers, layers, or the map implementation must first read `src/components/interface/map/CLAUDE.md` for full architecture context before doing any work.

## GIS Data Conversion Pipeline

Any prompt about the GIS data processing pipeline (converting GIS drops into AEGIS map products — tiles, COG, PMTiles, GeoJSON, mission grids, `properties.json`/`manifest.json`, or the `register`/Box publish flow) must first read `GIS_data_conversion_pipeline/esri-to-aegis-lunar-southpole/CLAUDE.md` before doing any work.

## Architecture Overview

The app is a monolithic full-stack TypeScript project with a React SPA frontend and an Express API backend, both in the same `src/` tree.

### Key Directories

| Path                            | Role                                                         |
| ------------------------------- | ------------------------------------------------------------ |
| `src/components/`               | React UI components (panes, pages, dashboard, interface)     |
| `src/components/interface/map/` | OpenLayers map implementation (active map layer)             |
| `src/pages/`                    | Top-level page components routed by React Router             |
| `src/store/`                    | Redux Toolkit slices, thunks, selectors, and store utilities |
| `src/client/`                   | Automerge doc handle access and the gated network adapter    |
| `src/operations/`               | Automerge mutation helpers (`apply*`, `stage*`, helpers)     |
| `src/http-client/`              | Typed `fetch` wrappers for every REST endpoint               |
| `src/utils/`                    | Shared helpers: logging, formatting, permissions, socket ops |
| `src/packages/`                 | Lightweight shared utilities (fetchFns, user helpers)        |
| `src/server/express/`           | Express app, REST routes, Socket.io setup                    |
| `src/server/database/`          | MikroORM config, entity models, migrations, seeds            |
| `src/server/automerge/`         | PostgreSQL storage adapter for Automerge documents           |

### Frontend

- **React 18** SPA bootstrapped by Vite.
- **Redux Toolkit** manages UI state only. Slices live in `src/store/` (no `slices/` subdirectory), async operations in `src/store/thunk/`, memoized selectors in `src/store/selectors.ts`. Entity data (missions, EVAs, stations, POIs, etc.) is **not** stored in Redux — it lives exclusively in Automerge documents. Redux slices track only UI state: selected items, expanded panels, navigation state, etc.
- **OpenLayers** drives the map canvas. Map-related components live under `src/components/interface/map/` (the three entry points are `AegisMapEditor.tsx`, `AegisMapDashboard.tsx`, and `AegisMapMinimap.tsx`). See `src/components/interface/map/CLAUDE.md` for full architecture details.
- **Automerge** (v3 + automerge-repo) is the primary data layer for all collaborative entities. The repo is initialized in `src/index.tsx` with a WebSocket adapter pointed at `/api/automergeSocket/`. All entity mutations (mission, EVA, station, POI, traverse, action, rex) go through Automerge; mutation helpers are in `src/operations/`. Selectors in `src/store/selectors.ts` read directly from Automerge doc state (e.g. `selectAsPlannedStations(mission: Mission)`) rather than from Redux.
- **Automerge mutation architecture** is organised into three layers to guarantee that each logical operation produces exactly one `.change()` patch (no half-built state visible to peers):
  - `apply*` (`src/operations/apply/`): inner draft mutators that receive `(m: Mission, args)` and mutate the doc. Pure sync; never call `.change()` or import `missionDocHandle`. _(ESLint-enforced.)_
  - `stage*` (`src/operations/stage/`): plan builders that receive a `Mission` snapshot and return a typed `*StageData` object (in `src/typings/thunkStageData.d.ts`) with all new uuids pre-allocated. Used for cascading multi-entity operations and any reusable plan-building logic shared across thunks. Two tiers exist:
    - **Sync stages** (default, most common): pure sync, no I/O. Examples: `stageDuplicateEva`, `stageDeleteRex`.
    - **Async stages** (allowed when needed): may `await` from a small allow-list of read-only data thunks (currently only `thunkGetElevation`). They still never call `.change()` and never call mutation thunks. Example: `stageLanderLocationUpdate`.
    - _(ESLint-enforced: `automergeDocHandles` blocked entirely; `store/thunk/**` blocked except the explicit allow-list.)_
  - `thunk*` (`src/store/thunk/*`): async orchestrators that may pre-fetch elevation/REST, then run a single `.change()` per logical operation.
  - **`withMissionChange`** (`src/client/automergeDocHandles.ts`): the only sanctioned mutation entry-point for components. Wraps the null-guard and `.change()` call so callers never have to handle either: `withMissionChange((m) => applyFoo(m, args))`. Composing multiple `apply*` inside one call is atomic.
  - See `src/operations/README.md` for the full convention with examples.
- **Socket.io** client syncs non-Automerge real-time events (connection status, heartbeats, version checks).
- Vite path aliases map `"store"`, `"components"`, `"utils"`, etc. directly to `src/` subdirectories — use these aliases in imports.
- **`react-hooks/set-state-in-effect` is enabled.** Do not copy props or derived values into state from a `useEffect`. Compute the value during render (or with `useMemo`). To reset local state when a prop changes, keep the last synced prop value in state and compare during render (`if (synced !== prop) { setSynced(prop); setLocal(...); }`), or give the component a `key` so it remounts (the admin layer and sublayer edit modals use the record uuid). Calling `setState` from a subscription or timer callback inside an effect is still fine.
- **Form fields** — use the exported components in `src/components/interface/form/globalFields.tsx` (`InLineEditInput`, `TextArea`, `Checkbox`, `Dropdown`, ...) or the Automerge variants in `globalFieldsAutomerge.tsx`. The final-form `FFInput` / `FFTextArea` are internal to `globalFields.tsx` and not exported. Validate with the `validators` from `formValidators.ts`; the components apply the matching input filters (for example, digits only for `mustBeNumber`) and the standard error border and warning-icon tooltip. `validators.required` treats whitespace-only text as empty. Do not add per-feature validators that repeat these checks.
- **Refs and render** — the `react-hooks/refs` rule is enabled and has no suppressions in the codebase. Do not read or write `ref.current` during render or list it in a hook dependency array; keep render-time values in state or props.

### TypeScript Type Conventions

- **Types are ambient.** Domain/data types live in `.d.ts` files under `src/typings/` (e.g. `stm.d.ts`, `store.d.ts`, `thunkStageData.d.ts`) and are declared _without_ `export` — they are globally available across the codebase with no import needed. **Do not `export` types** and do not import them; reference them by name directly.
- **Where types go:** any type that describes data (entities, computed shapes, context values, function args/returns, unions, enums-as-unions) belongs in the appropriate `src/typings/*.d.ts` file, _not_ inline with the code that uses it.
- **The one exception is component prop interfaces.** A React component's props type may be declared inline in the component file (e.g. `type Props = {...}` or an inline `FunctionComponent<{...}>`), since it is local to that component and not shared. Everything else goes in a `.d.ts`.

### Backend

- **Express 5** REST API on port 4001. Routes are organized by resource under `src/server/express/routes/`. REST routes cover infrastructure and admin concerns (auth, users, doc listings, elevation, grids, mission management utilities). Entity create/read/update/delete for action/eva/poi/rex/station/traverse/folder/preset/STM is **not** handled via REST — those operations go through Automerge. The `layer` and `sublayer` routes are kept for the GIS pipeline (`register.py`) and the admin layers page; they read and write the mission Automerge doc on the server.
- **Elevation sampling** runs natively in the API through `src/server/raster/` and
  `src/server/elevation/`. It reads each mission's configured GeoTIFF directly from `STATIC_DIR`;
  there is no separate GDAL/Python runtime service. A configured DEM missing from disk (`ENOENT`,
  carried back from the raster worker as the error `code`) returns 404 "Mission DEM file not
  found", which the client's terrain profile sync treats as permanent and does not retry.
- **Terrain profile cache** — committed traverse and station walkback profiles are cached in the
  `terrain_profile_cache_db` table, keyed by `(mission_id, entity_uuid)`. `entity_uuid` is the
  traverse or station uuid, sent by the client as `entityUuid` on terrain profile requests.
  Client and server share `profileInputSignature`; `input_signature` stores geometry, sampling
  settings, and the DEM filepath. DEM releases use distinct filepaths; cache lookups do not poll
  file size or timestamps.
- **Drag-preview profile coalescing** — queued preview samples are coalesced per
  `${missionId}:${entityUuid}:preview` (no user or session part), and the superseded request gets 409. `thunkFetchTerrainProfile` fulfills with `null` on 409; callers narrow with
  `thunkFetchTerrainProfile.fulfilled.match(...)` and keep the existing preview. Unit tests that
  mock `store/thunk/thunkTerrainProfile` must give the mocked thunk a `fulfilled.match`.
- **MikroORM 6** with PostgreSQL. Entity models live in `src/server/database/models/`. Legacy ORM definitions for entities that moved into the mission doc live in `_legacyModels.ts` and are used only by Automerge migrations; the folder, layer, sublayer, preset, and STM tables are read with raw SQL by `Migration20261009000000` and then dropped. Every request runs inside a `RequestContext` middleware for ORM isolation.
- **Socket.io** runs on a single Socket.IO server instance mounted at path `/api/socket`, hosting multiple namespaces. Create the http server and Socket.IO server only through `createHttpServerWithSocketIo(app)` (`src/server/express/httpServer.ts`). It passes the Express app to `createServer` before Socket.IO attaches. Never add Express later with `server.on("request", app)`: Express would then also receive plain HTTP requests to `/api/socket`, throw `ERR_HTTP_HEADERS_SENT` after Socket.IO's 400, and exit the process (see `docs/app-socket.md`).
  - **Default namespace** (`/`) — handles AEGIS web-client connections: visitor presence, and heartbeats (`statusFromServer` every 10s). Handlers are in `src/server/express/sockets.ts`. It also carries the payload-free `bannersChanged` broadcast for notification banners (see below). Each browser tab holds **one** shared default-namespace socket (`getClientSocket()` in `src/utils/clientSocketHelpers.ts`), opened on every page with `multiplex: false` and reconnected only by login and logout (`reconnectClientSocket`) so its handshake carries the current `aegis-session` cookie; `SocketClient` is mounted once in `App.tsx`. The default namespace runs the REST API's `appSession` cookie-session middleware (`src/server/express/appSession.ts`) through `socketio.use` with a header-discarding response; do not use `socketio.engine.use`, whose upgrade response throws when cookie-session clears an invalid signature and exits the process. `visitorJoin` records who the visitor is and does not join a room; `visitorPageChange` reports the page (`home`, `mission`, `dashboard`, `admin`, `versionCheck`, `other`) and joins the mission room (`mission:<id>`; any `missionId` other than a positive integer or null is rejected) only on mission and dashboard pages once that mission's permissions are loaded. The admin socket status page lists every visitor with its page. Admin inspector pages use `joinInspectorRoom` / `inspectorLeave` on the shared socket; the server ignores `inspectorJoin` unless the handshake session belongs to a persisted super-admin user in `App_User_db` (VDP-3656), removes a member from the room when an edit or deletion through `/api/v1/appUsers` leaves it without super admin, and answers its optional acknowledgement with whether the socket joined. Apart from `missionId`, `visitorJoin` and `visitorPageChange` payloads are not validated; the handlers, `disconnect`, and the heartbeat interval catch and log errors through `serverLogger` so a malformed payload cannot crash the server. Full details: `docs/app-socket.md`.
  - **`/maestro/v2` namespace** — Maestro v2. Auth is enforced via EMSS token middleware. Emits `dataAll` (full `AegisSlice.AegisSlice` payload) throttled at 500 ms per mission to the room `maestro{missionId}`. Each `AegisAction` in the slice carries `markerId`, `containerId`, and `secondaryContainerId` from the REX action entry keyed by that action's uuid (`null` when no entry exists); Maestro sends the same three fields back in `MDAU` `actionEntries`, and they are merged into `rex.actionEntries`. Handlers: `missionJoin`, `missionLeave`, `subscribeToEva`, `unsubscribeToEva`, `getEverything`, `sendMDAU` (receives `MDAU.MaestroDataAegisUses` and writes back station updates to the Automerge doc), `getDebugInfo`. Setup in `src/server/maestro/v2/sockets-maestro.ts`; emission logic in `src/server/maestro/v2/sockets-maestro-emitters.ts`.
  - **`/dust/v1` namespace** — DUST (another external app-to-app client). Auth is enforced via `DUST_TOKEN` middleware (`dustTokenIsValid` in `src/utils/permissions.ts`), checked against `process.env.DUST_TOKEN`, and also accepts the `EMSS_TOKEN` master key (`emssTokenIsValid`) — see the "EMSS Token Is a Master Key" note below. Visitors join a mission room named `dust{missionId}`. Handlers: `missionJoin`, `getEverything`, `getDebugInfo`. `missionJoin` only acknowledges success once the mission's automerge doc listener is installed; a setup failure rolls back the join (visitor removed, room left) and answers `{ status: "error" }` so the client can retry. `getEverything(missionId, callback)` is an on-demand full resync returning `DustPosEntriesUpdate[]` for **every** rex on the mission (running or not); it reads only the doc handle cached by `missionJoin`, so it fails with `{ status: "error" }` unless the socket has successfully joined that mission first. Emits `posEntriesUpdate` (full current `posEntries` list for a running rex, in human-readable form with pos type/source names resolved, plus mission/rex/eva name+uuid) whenever anything in a running rex's payload changes — crew position add/edit/delete, pos type/source rename, or mission/rex/eva rename. Change detection compares the whole canonical payload, not just the `posEntries` array reference. Emits only to the mission's room, skipped entirely if no DUST sockets are connected at all, and skipped per-mission if that mission's room is empty. Setup in `src/server/dust/v1/sockets-dust.ts`; automerge doc-change diffing/emit logic in `src/server/dust/v1/sockets-dust-emitters.ts`; message types in `src/server/dust/v1/types/socketioDust.d.ts`. Connection/visitor state lives in `globalValues.dustV1`.

### EMSS Token Is a Master Key

`EMSS_TOKEN` (validated by `emssTokenIsValid` in `src/utils/permissions.ts`) is a master key that overrides and grants access to **every** AEGIS REST API and external Socket.IO namespace, not just EMSS/Maestro-specific ones — see its use in `hasPerms`. **Any new REST endpoint or external socket namespace that enforces its own token/auth scheme must also accept `EMSS_TOKEN` as an alternate credential**, alongside whatever endpoint-specific token it defines (e.g. the `/dust/v1` namespace accepts both `DUST_TOKEN` and `EMSS_TOKEN`). When adding a new integration's auth middleware, call `emssTokenIsValid(token)` as a fallback check. The browser-only `/api/automergeSocket/` endpoint is an exception: it sits behind Launchpad auth in nginx and authenticates solely with the `aegis-session` cookie.

### Maestro Type Files — Do Not Modify Without Coordination

The following type declaration files define the contract between AEGIS and the external Maestro application. **AI agents must never modify these files.** Any change requires explicit coordination with the Maestro developer team, as both sides must update simultaneously:

- `src/server/maestro/v2/types/aegisSlice.d.ts` — `AegisSlice` namespace (outbound payload shape)
- `src/server/maestro/v2/types/mdau.d.ts` — `MDAU` namespace (inbound payload shape)

- **Automerge repo** network adapter mounts at `/api/automergeSocket/` via WebSocket upgrade, using a custom `PostgresStorageAdapter` to persist documents to PostgreSQL.
- **Authentication** is delegated to `@emss/oauth2-proxy-backend`; secrets and environment config come from `env.secret.ts` (gitignored) and dotenv.

### Shared Authentication (Launchpad)

AEGIS does not run its own oauth2-proxy. nginx sends every `auth_request` to the shared EMSS oauth2-proxy (`emss/auth`) at `https://${AUTH_HOST}`, which owns the Launchpad login for all EMSS apps (CODA and Talkybot use the same service).

- **Configuration** — `AUTH_HOST` (`emss-auth.fit.nasa.gov`) and `AUTH_COOKIE_NAME` (`EMSS_SESSION`) are set in `env.config.ts` and passed to the nginx container by `docker-compose.yml`. Every environment uses the production auth service, so dev servers and int sign in with production Launchpad identities.
- **nginx files** — `docker/nginx/root/` mirrors the image filesystem and is copied to `/` by the nginx Dockerfile. `etc/nginx/templates/setup-auth.conf.template` (the `/oauth2/*`, `/login`, `/logout`, `/is-logged-in` routes) and `route-require-auth.conf.template` (included by every protected location) are rendered into `/etc/nginx/conf.d/` at container start by the nginx image entrypoint, which substitutes only environment variables that are set. Include the rendered `/etc/nginx/conf.d/*.conf` paths from `nginx.conf`, not the templates.
- **Sign-in redirect** — a protected request without a session returns 401 from the shared proxy; `@error401` in `nginx.conf` redirects to `/oauth2/sign_in?rd=<full request URL>`. The URL is percent-encoded by the njs function in `etc/nginx/rd.js` so a query string containing `&` is not cut short. Launchpad redirects back to the shared proxy only, which then returns the browser to the `rd` URL, so new AEGIS hosts need no Launchpad registration. The shared proxy accepts `rd` hosts under `*.fit.nasa.gov` and `*.xi-emss.jsc.nasa.gov`.
- **Session cookie** — `EMSS_SESSION` is set on `.nasa.gov`, so one login covers every EMSS app. It is separate from the AEGIS app login cookie (`aegis-session`).
- **User identity** — for locations that include `route-require-auth.conf`, nginx forwards the Launchpad JWT to the API as `X-Access-Token`; `getUser` (`src/packages/getUser.ts`) decodes it with `getUserFromJWT`. Only `/api/v1/user/current` and `/api/v1/log/from-client` receive it; the rest of `/api/v1/` is not behind nginx auth and uses the AEGIS app session or tokens.
- **Local development** — `npm run dev` does not use nginx; `MOCK_USER=true` supplies a mock Launchpad user. `npm run docker:preview` uses the shared proxy, so it needs network access to `AUTH_HOST` and a real Launchpad login.

### Automerge Socket Epoch Gate (`serverEpochUuid`)

A browser tab left open across a server restart holds in-memory Automerge state authored against the pre-restart document. Reconnecting would merge those stale changes back in — most damaging right after a schema migration. The gate prevents that by refusing the reconnect and forcing a full page reload, which discards all client Automerge state (the client `Repo` has no storage adapter, so nothing survives a reload).

- **`serverEpochUuid`** identifies one server lifetime. It is a uuid generated at boot in `src/server/express/server.ts` and carried on `AppVersion` alongside `version`/`gitCommit`, so `GET /api/v1/version` and the Socket.IO `version` event both serve it. Any restart of the apiv1 process — including a normal deploy, where a bare `compose up -d` recreates apiv1 — produces a new value.
- **Server gate (authoritative)** — the HTTP `upgrade` handler in `src/server/express/server.ts` compares the `?serverEpochUuid=` query parameter against the current value and answers a raw `426 Upgrade Required` on any mismatch or omission. It must `return` silently for every non-Automerge path, since Socket.IO shares the same `upgrade` listener.
- **Client adapter** — `VersionGatedNetworkAdapter` (`src/client/automerge-network-adapter.ts`) wraps the vendor WebSocket adapter, appends the epoch to the URL, and polls `/api/v1/version` every 5s while disconnected. A matching epoch reconnects; a differing one blocks permanently and redirects to `/versionCheck`. A failed fetch (server down mid-deploy) keeps polling without redirecting. It never emits `close` (that would permanently remove it from the `NetworkSubsystem`) and force-readies after ~1s so a blocked gate cannot hang `whenReady()` callers.
- **Peer id per connection** — the adapter connects with the repo peer id plus a second random suffix that is new for every connection attempt (`ptvu1-wma-k3x`; the repo itself keeps `ptvu1-wma`), and rewrites `senderId`/`targetId` between the two. The server's `sharePolicy` never announces, so it does not restart sync for a peer id it has seen and keeps that peer's old in-memory sync state. Reusing the id after a dropped connection let a server sync message lost in the closing socket leave both sides exchanging sync messages indefinitely without converging, which held the server's main thread at a full core until the tab reloaded. Server peer logs therefore show the connection id; its prefix matches `automergeRepoClientIdAssigned`. Regression test: `src/tests/vitest/utils/versionGatedNetworkAdapterReconnectSync.test.ts`.
- **Read-only UI** — `connection.automergeConnectionStatus` feeds `isConnected` in `src/store/selectors.ts`, so losing only the Automerge socket now also disables the Edit toggle and form Save buttons.
- **Authentication and authorization (VDP-3657)** — the upgrade also requires an authenticated `aegis-session` cookie whose user exists in `App_User_db`; anything else is refused with a raw `401` after the epoch check. Logged-out tabs start dormant (`initiallyAuthenticated: false`) and do not open the socket or poll until login (`reconnectAutomergeSocket`); logout and rejected login pause the socket (`disconnectAutomergeSocket`). While disconnected with a matching epoch, the adapter probes `/oauth2/auth` before reconnecting and redirects to the current URL on 401/redirect so an expired Launchpad session re-authenticates cleanly. The user row and permissions are read once per connection; editing or deleting a user through `/api/v1/appUsers` closes that user's open Automerge sockets (and any in-flight upgrade for that user) with 1008 (`closeSocketsForUsers`, reached through `globalValues.automergeNetworkAdapter`). On a 1008 close (from an admin edit/deletion or a view-only client pushing changes), `VersionGatedNetworkAdapter` blocks reconnects and redirects to `/versionCheck?reason=permissions&returnUrl=...` to discard local unaccepted Automerge changes and reload; if the close reason is `"Mission archived"`, it reloads the current URL directly so the catalog check shows the archived message. `GET /api/v1/auth/isLoggedIn` reads `App_User_db` to refresh the `aegis-session` cookie (or clear it if deleted) so the UI matches what the socket enforces. `AuthorizedNetworkAdapter` (`src/server/automerge/authorizedNetworkAdapter.ts`) enforces per-mission view permission for every document message (unknown documents get `doc-unavailable`), closes view-only sockets pushing change-carrying sync or request messages with 1008, and drops view-only ephemeral messages.
- Note for local development: nodemon restarts the API process, so saving a server file changes the epoch and forces open dev tabs to reload.

### Notification Banners

Super admins manage banner messages at `/admin/notificationBanners`. Banners are stored in `notification_banner_db` and served by `/api/v1/notificationBanner` (`src/server/express/routes/notificationBanner.ts`). Each banner has a message, an `enabled` switch, an optional UTC start/end window, a scope (application-wide, or a list of missions shown on `/mission/:id`), a `#RRGGBB` background, and a `#RRGGBB` text color (the admin page only offers white or black). `NotificationBannerBar` (`src/components/page/notificationBannerBar.tsx`) is mounted once in `App.tsx` above the routes, so every page shows it except the dashboard (`/dashboard/:id`), where it renders nothing for any scope; routed pages fill the remaining height, so full-height pages must use `height: 100%`, not `100vh`. On any change, and at each start/end time (one server timer, `globalValues.notificationBannerTimer`), the server emits `bannersChanged` on the default namespace and clients refetch `GET /active` over REST. Users can dismiss a banner until they refresh the page. Full details: `docs/notification-banners.md`.

### Archived Missions

`mission.archivedAt` is copied into the mission catalog (`mission_catalog_db.summary`) when a mission is archived. The mission page and the dashboard read it from `GET /api/v1/missionCatalog/:missionId` (view permission, reads only the catalog) in parallel with the login check. If the mission is archived, they show the archived message and skip `populateStore`, so the Automerge document is never loaded. Both use `getMissionSummaryOrNull` (`src/http-client/mission.ts`), which returns `null` if the summary cannot be read; the page then loads normally and falls back to the document's `archivedAt`. For an archived mission, the tab title is set from the summary's `name`, because the document is not loaded. A 401 from the summary route is logged as `api-route:missionCatalog:GET:unauthorizedRequestMissingViewPermission`. Both pages render the shared `ArchivedMissionMessage` component on its own (no page header), which fills the page height and scales its text and the EMSS logo down to fit small windows, up to a 2rem font and a 500px logo. The browser mission harness answers `/api/v1/missionCatalog/:id` from the in-memory document.

Server-side archive access has no separate in-memory copy: `mission.archivedAt` in the document is the source of truth and the catalog row is its index. `AuthorizedNetworkAdapter` refuses non-change document messages for an archived mission with `doc-unavailable` without closing the socket (so the same socket keeps syncing other missions), and closes sockets pushing change-carrying `sync`/`request` messages to an archived mission with `1008` `"Mission archived"` so the client reloads and discards unaccepted local edits. It reads `archivedAt` from the loaded document when the server has one and otherwise from the catalog (`missionIsArchivedInCatalog` in `src/server/automerge/missionCatalog.ts`), and does not cache the result. `archiveMission` (`src/server/automerge/archiveMission.ts`, called by `POST /api/v1/missionAutomerge/archive`) writes `archivedAt`, refreshes the catalog, and notifies the default-namespace mission room (`notifyMissionArchiveChange`) with `missionArchived` or `missionUnarchived`. Archiving never removes browser, Maestro v2, or DUST v1 visitors from their rooms, so unarchiving can notify them. The Maestro and DUST steps live in their own folders and are called from `archiveMission`: `pauseMaestroForArchivedMission` / `resumeMaestroForUnarchivedMission` / `notifyMaestroArchiveChange` in `src/server/maestro/v2/sockets-maestro-emitters.ts`, and `pauseDustForArchivedMission` / `resumeDustForUnarchivedMission` / `notifyDustArchiveChange` in `src/server/dust/v1/sockets-dust-emitters.ts`. When archiving, the pause functions run right after `archivedAt` is written and before the catalog write, so Maestro `sendMDAU` cannot write through a cached handle while the catalog write is in flight: they remove the Maestro and DUST document listeners and handles and clear that mission's Maestro EVA subscriptions. After the catalog write, `missionArchived` is sent to the default-namespace, Maestro, and DUST rooms; then the document is flushed and unloaded once no other requests retain mission documents. Without a handle, Maestro `sendMDAU` and `subscribeToEva` fail and nothing is sent to either room. Unarchiving sets `archivedAt` to `null` in the document and refreshes the catalog before notifying anyone. For each of the Maestro and DUST rooms that still has visitors, it attaches the listener, then sends `missionUnarchived` to both rooms; no data is pushed, so `dataAll` / `posEntriesUpdate` resume on the next document change. Maestro must subscribe to EVAs again. A Maestro or DUST `missionJoin` on an archived mission succeeds without loading the document and also receives `missionArchived`; if an archive finishes while a join loads the document, the listener setup sees `archivedAt` and attaches nothing. `/admin/serverSocketStatus` loads mission summaries from `GET /api/v1/missionCatalog` (which includes archived missions) and shows an "Archived" badge on a mission's group from the summary's `archivedAt`. `notifyMissionArchiveChange` sends `missionArchived` / `missionUnarchived` to the mission room and the `inspector` room in one emit, and the page fetches the summaries again on either event, so the badge updates live. On `missionArchived`, the mission page and dashboard show the archived message and reload the page (`reloadCurrentPage`) when the document had been loaded so the browser discards in-memory Automerge state and rechecks the catalog; connected clients may also receive `archivedAt` by sync, but the document can be unloaded before the throttled sync message is sent, so the event is what open tabs rely on. On `missionUnarchived`, a mission page or dashboard showing the archived message reloads (`reloadCurrentPage`), while active pages ignore it. `visitorPageChange`, Maestro `missionJoin`, and DUST `missionJoin` join the room first and then read the catalog, so a join either receives the archive event or sees the archived row; `visitorPageChange` answers an archived mission with `missionArchived` without removing the socket from the room, which also covers a tab that was disconnected during the archive. `getEverything` in both namespaces rejects archived missions without disconnecting. If the catalog write fails, the document has already changed and is the source of truth, so `archiveMission` still notifies every room and still pauses (archive) or resumes (unarchive) Maestro and DUST before rethrowing. After a failed archive, the adapter refuses sync and the document stays loaded until the maintenance sweep refreshes the catalog and unloads it. Archived missions are excluded from `getRunningMissionListings` on startup and from idle retention even if browser, Maestro, or DUST visitors remain in its rooms or a REX was running, and duplicating a mission clears `archivedAt` so the copy stays active. The browser mission harness replaces the shared socket with a fake (`mission.emitServerSocketEvent`) and stubs `reloadCurrentPage`.

### Assets Report

The Reports pane's **Assets** tab (`src/components/panes/reports/assets/assets-report-page.tsx`) summarizes what was placed, where, and when for each asset: a static JPEG of every placed asset and the lander over the selected preset with labels and the grid, beside a table of placed assets (grid location and lat/lng, elevation, radius, PET with its EVA/REX, notes). A "Show assets not placed" checkbox adds unplaced assets to the table; they are otherwise not shown or counted. The image is captured from an offscreen `"report"`-mode map (`AegisMapReport`), which mounts only the preset layers, grid, lander and asset behaviors, draws assets hidden by visibility flags (`asset.includeHidden`) and always draws the grid (`grid.alwaysVisible`). Export PDF builds the report with `jspdf` (dynamically imported): the map on page 1, the table rows shown on screen from page 2. Full details: `src/components/panes/reports/assets/CLAUDE.md` and the "Report map capture" note in `src/components/interface/map/CLAUDE.md`.

### Displayed REX Activity Status

Derive the status shown for a REX station, traverse, or action entry with `resolveDisplayedRexStatus` (`src/utils/component-helpers.ts`), never from the raw `rexStatus`. A `skipped` status always wins. Otherwise, both crews at 100% (`maestroPercentCompleteEv1/Ev2`) shows `complete`, because Maestro leaves an activity `in-progress` while an IV step is unchecked. The left-panel sequence rows, the status checkbox, the dashboard map in-progress highlighting (station ring, action markers and labels, Follow mode), and the dashboard timeline activity bars all use it. The left panel shows skipped with the strike-out style and the skipped icon; the dashboard timeline shows skipped with the same grey as complete. On the dashboard timeline, each crew's (EV1/EV2) box is grey when the activity is complete or skipped or that crew is at 100%, green only when the activity is `in-progress` and that crew is above 0%, and uncolored otherwise. Maestro does not report whether a crew has started, so a crew at 0% stays uncolored even though Maestro's own timeline may show it green. Maestro never sends `skipped` for stations or traverses, only for actions.

### Emoji Rendering

Icons are stored as emoji-mart "unified" hex strings (e.g. `1f534`, `1f9d1-200d-1f680`). Emojis are drawn as Microsoft Fluent emoji SVGs (Color style, MIT licensed). The SVGs are not committed: the `aegis-fluent-emoji` Vite plugin (`scripts/fluent-emoji/`, details in its `README.md`) renders them from the `@iconify-json/fluent-emoji` devDependency, serves them from memory in dev and Vitest, and writes them to `assets/fluent-emoji-<hash>/` in the build. `getFluentEmojiSvg` (`src/utils/emojis.ts`) looks values up in the plugin's `virtual:fluent-emoji-svgs` index, ignoring case and `fe0f`; any value without an SVG (flags, family/couple emojis, anything newer than the set, invalid values) renders as `PICK_AN_ICON` (❔ `2754`, the "pick an icon" icon, also shown for entities with no icon) and logs a `clientLogger` warning once per value, so it looks the same on every OS. Render icon values with `EmojiRenderer`, not `String.fromCodePoint`: it renders the SVG as a 1em `<img>` (alt = the emoji character) in a box that reserves the system font glyph's space, and falls back to text on a load error. Map and POS markers go through `renderEmojiToCanvas`, which draws the glyph first, swaps in the SVG with the same drop shadow when it loads, and repaints the map. In tests, find icons with `emojiIcon` (Vitest browser `browserAssertions.ts`, Playwright `planningHelpers.ts`), which matches either form.

**Upgrading `@iconify-json/fluent-emoji` or `@iconify-json/fluent-emoji-flat`:** stored icon values must keep rendering the same image. Before committing an upgrade, diff the old and new versions: render both with the logic in `scripts/fluent-emoji/vitePlugin.ts` and compare the code point lists and each SVG's content. Report every added, changed, and removed code point, and every code point whose icon name changed, to the user. Treat a removed or remapped code point as blocking: check a production dump for stored icon values that use it, and replace them in a new Automerge migration in the same change. Update the coverage numbers in `scripts/fluent-emoji/README.md`.

The emoji picker (emoji-mart, `EmojiPicker`) hides every emoji without a Fluent emoji SVG (`exceptEmojis`) and offers no skin tones: the selector is hidden, a saved tone is cleared, and any tone is stripped from the selected value. Known issue: the picker itself still draws with the system emoji font, so on Windows 10 some offered emojis (for example, newer ZWJ sequences) can look wrong in the picker while rendering correctly after selection. emoji-mart only supports non-native emojis as a single spritesheet laid out to its own grid.

### Lander Location Updates

Change the lander location only through `thunkDocUpdateLanderLocation` (`src/store/thunk/thunkMission.ts`), which the mission preferences pane and the map lander marker use. In one change, it moves the lander, every lander egress/ingress station (`isLanderXgress`), the walkback end of every placed station, and the lander end of every egress/ingress traverse that touches a lander station, in the as-planned and every REX scope. It skips the update when the location is unchanged. If the elevation lookup fails, it still writes the move and sets `landerElevationMeters` and the lander station elevations to `null`. Once stations are placed (`missionHasLanderDependentEntities` in `src/store/storeUtils/mission.ts`), the admin mission page disables its lander latitude, longitude, elevation, and Calculate controls, and the server `missionAutomerge/fields` route rejects lander changes. Before that, the admin page edits them directly.

### Data Flow

```
Browser ──HTTP──▶ Express REST routes ──▶ MikroORM ──▶ PostgreSQL
       ──WS──▶   Automerge repo adapter ──▶ PostgresStorageAdapter ──▶ PostgreSQL
       ──WS──▶   Socket.io handlers
```

REST responses are wrapped as `WrappedResponse<T>` with a `status` field (`"success"` | `"failure"` | `"error"`) — match this shape in all new endpoints and `http-client/` functions.

### Domain Concepts

The app organizes around these core entities. Since the Automerge entity migration, the storage layer differs per entity — see the table below:

| Entity                      | Automerge helpers (`src/operations/apply/`)          | Redux slice (UI state only) | DB model   | REST routes     |
| --------------------------- | ---------------------------------------------------- | --------------------------- | ---------- | --------------- |
| **Mission**                 | `apply-mission.ts` + sub-files                       | `mission.ts`                | ✅         | ✅              |
| **EVA**                     | `apply-eva.ts`                                       | `eva.ts`                    | ❌ dropped | ❌ removed      |
| **POI**                     | `apply-poi.ts`                                       | `poi.ts`                    | ❌ dropped | ❌ removed      |
| **Station**                 | `apply-station.ts`                                   | `station.ts`                | ❌ dropped | ❌ removed      |
| **Traverse**                | `apply-traverse.ts`                                  | `traverse.ts`               | ❌ dropped | ❌ removed      |
| **Action / ActionTemplate** | `apply-action.ts`, `apply-mission-actionTemplate.ts` | `action.ts`                 | ❌ dropped | ❌ removed      |
| **Rex**                     | `apply-rex.ts`                                       | `rex.ts`                    | ❌ dropped | ✅ (emss only)  |
| **STM levels / rules**      | `apply-mission-stm.ts`                               | `stm.ts`                    | ❌ dropped | ❌ removed      |
| **Layers / Sublayers**      | `apply-mission-layer.ts`                             | —                           | ❌ dropped | ✅ (doc-backed) |
| **Preset**                  | `apply-mission-preset.ts`                            | `preset.ts`                 | ❌ dropped | ❌ removed      |
| **Folder**                  | `apply-mission-folder.ts`                            | `interface.ts`              | ❌ dropped | ❌ removed      |
| **Asset**                   | `apply-asset.ts`                                     | `asset.ts`                  | ❌ none    | ❌ none         |

- **Mission** — top-level planning container; Automerge document root. Per-mission doc holds all collaborative entity data.
- **EVA** — Extra-Vehicular Activity; lives inside the mission Automerge doc.
- **POI** — Points of Interest on the lunar surface; lives inside the mission Automerge doc.
- **Station** — named surface locations; lives inside the mission Automerge doc.
- **Traverse** — planned paths between stations; lives inside the mission Automerge doc.
- **Action / ActionTemplate** — reusable task definitions; live inside the mission Automerge doc.
- **Rex** — Resource/exploration data; lives inside the mission Automerge doc.
- **STM** — Science Traceability Matrix (`stmLevel1s` → `stmLevel2s` → `stmLevel3s`, plus `stmRules`); lives inside the mission Automerge doc. `action.stmPriorities` and `stmRule.stmUuid` reference level 3 uuids.
- **Layers / Sublayers** — GIS map layers (`layers`, `sublayers`); live inside the mission Automerge doc. Adding, moving, or deleting a layer or sublayer updates every preset's `layerOrder` and `mapSublayerControls` in the same change.
- **Preset** — saved map display configurations (`presets`); live inside the mission Automerge doc and are edited with the global edit toggle like stations.
- **Asset** — tracked point assets (`assets`); mission data, not EVA/REX data, so one asset appears in every EVA and REX. Edited from the Assets tab of the floating map widget with mission edit permission and the global Edit toggle, through a Redux edit session (`state.asset.inEdit`, covering both Add and Edit) written in one change on Save. `location` and `placement` (the running-REX/PET record from when the location was set) are both null until placed. Grouped by `type: "asset"` folders whose `visible` flag, like each asset's own `visible`, is shared on every viewer's maps.
- **Folder** — left-panel folders for POIs, stations, EVAs, and presets (`folders`); live inside the mission Automerge doc. Deleting an entity removes it from every folder in the same change. Station and POI folder map visibility (`folder.visible`) is shared through the doc; folder open/closed state is UI-only (`interface.foldersInterface`, cookie-backed).

> **Note**: "DB model (legacy)" means a MikroORM model still exists and is used by `src/server/automerge/migration.ts` to seed Automerge docs from existing PostgreSQL data, but is no longer written at runtime.

### EVA / REX Relationship and `uuid` vs `refUuid`

Every EVA, station, traverse, and action carries **two** identifiers:

- **`uuid`** — globally unique per entity instance. Always the key in `mission.evas`, `mission.stations`, `mission.traverses`, `mission.actions`.
- **`refUuid`** — a stable identity that is **preserved across REX duplication**. It is only unique _within a scope_ (see below), never globally.

**Executing an EVA creates a REX.** A REX ("realtime execution") is created from an as-planned EVA. Creating it **deep-duplicates** the EVA plus every station, traverse, and action belonging to that EVA. The duplicates keep their original `refUuid` values but receive **new `uuid`s**. Creating a second REX from the same EVA repeats the process, producing another parallel copy.

This yields a set of **scopes** for any given mission:

- the **as-planned** scope (EVAs not referenced by any `rex.evaUuid`), and
- one scope **per REX** (the EVA at `rex.evaUuid` and it's entities).

A single `refUuid` therefore resolves to one `uuid` _per scope_: `ref-s1` may exist as `uuid-s1` as-planned, `uuid-s1-rex-a` under REX A, and `uuid-s1-rex-b` under REX B. **Any `refUuid` → `uuid` lookup must be scoped by `rexUuid` (or `null` for as-planned).**

**Resolving the members of a scope.** There is no back-pointer from a station, traverse, or action to its EVA — membership is derived from the EVA's `sequence`:

- **Stations and traverses** — the `sequence` items of that scope's EVA(s). Use `getSequenceStationUuids` / `getSequenceTraverseUuids` from `src/operations/helpers/evaSequence.ts` rather than indexing the sequence directly. Sequence items may hold an empty uuid placeholder, so filter those out.
- **Actions** — every action whose `stationUuid` or `traverseUuid` is in the sets above.
- **The as-planned EVA matching a REX** — the EVA sharing `rexEva.refUuid` that is _not_ referenced by any `rex.evaUuid` (see `getAsPlannedEvaFromRefUuid` in `src/store/selectors.ts`).
- **Pairing as-planned entities with their REX copies** — build both scopes, then join them on `refUuid`. Because stations may be shared across as-planned EVAs, an entity can be absent from one side; skip unmatched entries rather than emitting a blank uuid (see `getExecuteUuids` in `src/server/maestro/v2/sockets-maestro-emitters.ts`).

**Sharing rules — stations and actions are many-to-many with EVAs; traverses are not:**

- A **station** may belong to zero EVAs, or to **several** as-planned EVAs at once (in their `sequence`, and/or as their `ingressLocationUuid` / `egressLocationUuid`).
- An **action** hangs off a station or a traverse, and therefore belongs to it's parent's entity's EVA — so a station's actions can likewise belong to **multiple** EVAs.
- A **traverse** is unique to exactly one EVA and is never shared between as-planned EVAs. (REX duplication still produces a per-REX copy with the same `refUuid`.)

Deleting cascades along the same relationship: deleting an as-planned EVA also deletes every REX whose EVA shares its `refUuid`, together with that REX EVA's stations, traverses, and actions (see `src/operations/stage/stage-eva.ts`).

## Technology Stack

- **Frontend**: React 18, Redux Toolkit, Vite, TypeScript, OpenLayers, Automerge 3, Socket.io-client, Axios, React Router 7, React Final Form, Paper.js, Dayjs
- **Backend**: Express 5, Node 26 LTS, Socket.io, Automerge-Repo, MikroORM 6, PostgreSQL 17
- **Testing**: Vitest (unit), Vitest browser mode (component/DOM), Playwright (E2E)
- **Linting**: ESLint, StyleLint, Prettier

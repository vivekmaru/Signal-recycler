# Context Index Readiness Config Review Guide

## Scope Summary

This branch exposes Context Index FTS5 readiness through `/api/config` so dashboard code can stop treating source indexing as implicitly available. The slice stays backend/API/type focused and avoids `ContextIndexView.tsx`.

## Subsystem Change Map

### API Config

- Adds `contextIndex` readiness to `/api/config`.
- Uses the existing lazy Context Index store initialization as the readiness probe.
- Returns `available: true`, `status: "available"`, and `error: null` when FTS-backed setup succeeds.
- Returns `available: false`, `status: "unavailable"`, and the setup error message when initialization fails.

### Shared Types

- Adds a shared `ContextIndexReadiness` discriminated union and schema.

### Web API Types

- Extends the dashboard API client `ApiConfig` type with `contextIndex`.
- Does not change the Context Index view behavior in this slice.

### API Tests

- Adds config tests for available and unavailable readiness behavior.
- Verifies unavailable readiness stays transparent without turning `/api/config` itself into a 503.

## Reviewer Focus Areas

- Confirm `/api/config` remains local-first and does not depend on network or cloud state.
- Confirm the readiness probe reports FTS/store initialization errors clearly.
- Confirm the UI-facing type shape is stable enough for a follow-up Context Index view gate.
- Confirm this branch does not overlap with the separate stale-preview-error work in `ContextIndexView.tsx`.

## Known Non-Blockers And Expected Warnings

- `/api/config` now initializes the lazy Context Index store as part of readiness probing.
- The API exposes the error message only, not stack traces or internal diagnostics.
- The dashboard does not yet render or enforce the new readiness field.

## Verification Commands And Results

- `pnpm --filter @signal-recycler/api test -- src/server.test.ts`
  - Red result before implementation: failed with missing `contextIndex` in `/api/config`.
  - Green result after implementation: passed, 23 files / 235 tests.
- `pnpm --filter @signal-recycler/shared type-check`
  - Result: passed.
- `pnpm --filter @signal-recycler/api type-check`
  - Result: passed.
- `pnpm --filter @signal-recycler/web type-check`
  - Result: passed.
- `git diff --check`
  - Result: passed.

## Explicit Out Of Scope

- Editing `ContextIndexView.tsx`.
- Adding a UI readiness banner or disabled state.
- Automatic FTS repair or SQLite extension installation.
- Changing `/api/context-index/*` 503 behavior.
- Cloud sync or non-local Context Index backends.

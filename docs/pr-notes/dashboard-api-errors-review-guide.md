# Dashboard API Errors Review Guide

## Scope Summary

Improves dashboard API error handling so failed API responses render concise user-facing messages while retaining raw response details for debugging.

## Subsystem Change Map

- `apps/web/src/api.ts`
  - Adds a typed `ApiError` with status metadata, a concise `userMessage`, and raw `debugDetail`.
  - Parses JSON error payloads for common message fields before falling back to a status-based message.
  - Keeps plain-text and stack-like response bodies out of dashboard error boxes.
  - Applies the same error parsing to JSON helpers and playbook export.
- `apps/web/src/api.test.ts`
  - Covers JSON API errors with raw debug detail preservation.
  - Covers plain-text debug responses rendering as status-based UI messages.

## Reviewer Focus Areas

- Confirm existing dashboard views can keep rendering `error.message` without showing raw stack traces or large response bodies.
- Confirm `ApiError.debugDetail` and `ApiError.responseBody` still preserve server output for debugging.
- Confirm JSON payload parsing handles the API's existing `error` and `message` shapes without requiring backend changes.

## Known Non-Blockers And Expected Warnings

- `pnpm install --frozen-lockfile` emitted the existing pnpm warning about ignored `esbuild` build scripts. Tests and type-check still passed.
- The UI does not add expandable debug details in error boxes; raw details remain available on the thrown `ApiError`.

## Verification Commands And Results

- `pnpm install --frozen-lockfile` - passed; installed missing worktree dependencies with the ignored-build-scripts warning noted above.
- `pnpm --filter @signal-recycler/web test -- api.test.ts` - passed; 12 files, 61 tests.
- `pnpm --filter @signal-recycler/web test` - passed; 12 files, 61 tests.
- `pnpm --filter @signal-recycler/web type-check` - passed.

## Explicit Out Of Scope

- Broad dashboard error UI redesign.
- Backend error response contract changes.
- In-app expandable debug detail panels.

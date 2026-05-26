# Dashboard API Errors Review Guide

## Scope Summary

Improves dashboard API error handling so failed API responses render concise user-facing messages while retaining raw response details for opt-in debugging.

## Subsystem Change Map

- `apps/web/src/api.ts`
  - Adds a typed `ApiError` with status metadata, a concise `userMessage`, and raw `debugDetail`.
  - Parses JSON error payloads for common message fields before falling back to a status-based message.
  - Keeps plain-text and stack-like response bodies out of dashboard error boxes.
  - Applies the same error parsing to JSON helpers and playbook export.
- `apps/web/src/lib/apiErrorPresenters.ts`
  - Adds dashboard-facing error presentation helpers that preserve `ApiError.debugDetail` separately from the displayed message.
  - Aggregates partial dashboard refresh failures into concise per-source text plus a combined debug-detail payload.
  - Uses source-specific fallback text for non-`Error` refresh failures so objects do not render as `[object Object]`.
- `apps/web/src/hooks/useDashboardData.ts`
  - Stores dashboard errors as `{ message, debugDetail }` instead of losing debug detail when polling catches failures.
- `apps/web/src/App.tsx`
  - Adds a restrained `<details>` disclosure to the top dashboard error banner only when debug detail exists.
- `apps/web/src/api.test.ts`
  - Covers JSON API errors with raw debug detail preservation.
  - Covers plain-text debug responses rendering as status-based UI messages.
- `apps/web/src/lib/apiErrorPresenters.test.ts`
  - Covers concise dashboard presentation of `ApiError` and partial refresh aggregation.
  - Covers non-`Error` partial refresh failures using stable source-specific fallback text.
- `apps/web/src/App.test.tsx`
  - Covers the error banner rendering with and without the optional debug disclosure.

## Reviewer Focus Areas

- Confirm existing dashboard views can keep rendering `error.message` without showing raw stack traces or large response bodies.
- Confirm `ApiError.debugDetail` and `ApiError.responseBody` still preserve server output for debugging.
- Confirm JSON payload parsing handles the API's existing `error` and `message` shapes without requiring backend changes.
- Confirm the new disclosure remains opt-in and visually subordinate to the normal error message.

## Known Non-Blockers And Expected Warnings

- `pnpm install --frozen-lockfile` may emit the existing pnpm warning about ignored `esbuild` build scripts in fresh worktrees.
- Debug details can include raw server output and stack-like text; they are hidden behind an explicit disclosure and should not be expanded by default.

## Verification Commands And Results

- `pnpm --filter @signal-recycler/web test -- apiErrorPresenters.test.ts App.test.tsx` - passed; 15 files, 69 tests.
- `pnpm --filter @signal-recycler/web test` - passed; 15 files, 69 tests.
- `pnpm --filter @signal-recycler/web type-check` - passed.
- PR #60 review follow-up red: `pnpm --filter @signal-recycler/web exec vitest run src/lib/apiErrorPresenters.test.ts -t "uses source-specific fallback"` failed before the fix because object refresh failures rendered as `[object Object]`.
- PR #60 review follow-up: `pnpm --filter @signal-recycler/web exec vitest run src/lib/apiErrorPresenters.test.ts -t "uses source-specific fallback"` - passed.
- PR #60 review follow-up: `pnpm --filter @signal-recycler/web exec vitest run src/lib/apiErrorPresenters.test.ts src/App.test.tsx` - passed, 2 files and 5 tests.
- PR #60 review follow-up: `pnpm --filter @signal-recycler/web type-check` - passed.

## Explicit Out Of Scope

- Broad dashboard error UI redesign.
- Backend error response contract changes.
- Adding debug disclosures to every app error box outside the dashboard/top-level API banner.

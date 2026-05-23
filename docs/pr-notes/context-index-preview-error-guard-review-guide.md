# Context Index Preview Error Guard Review Guide

## Scope summary

Fix stale Source Retrieval Preview failures in `ContextIndexView` without changing Context Index API/config behavior. The slice keeps UI behavior restrained: changing the prompt already clears visible preview errors, and failed preview responses now also validate the prompt/filter/request snapshot before showing an error.

## Subsystem-by-subsystem change map

- `apps/web/src/views/ContextIndexView.tsx`
  - Adds a `PreviewSnapshot` guard helper.
  - Uses the same request/prompt/filter freshness check for successful and failed preview responses.
  - Leaves preview loading cleanup request-id based so an ignored stale response can still end the spinner.
- `apps/web/src/views/ContextIndexView.test.ts`
  - Adds regression coverage for stale prompt and stale filter snapshots.

## Reviewer focus areas

- Confirm failed preview responses cannot surface an error after the user has changed the prompt.
- Confirm filter changes remain guarded and still clear old preview state.
- Confirm this branch does not change Context Index readiness, API routes, indexing config, or retrieval semantics.

## Known non-blockers and expected warnings

- The web package currently has no DOM-oriented component test setup, so the regression is covered through a view-module snapshot guard rather than a rendered UI interaction test.
- `pnpm install --frozen-lockfile` prints the existing pnpm warning about ignored `esbuild` build scripts.

## Verification commands and results

- `pnpm --filter @signal-recycler/web test -- apps/web/src/views/ContextIndexView.test.ts`
  - Red before implementation: 2 failing regression tests because `isCurrentPreviewSnapshot` was not implemented.
  - Green after implementation: 13 test files passed, 65 tests passed.
- `pnpm --filter @signal-recycler/web type-check`
  - Passed.

## Explicit out-of-scope items

- Context Index readiness behavior.
- API/config changes.
- New DOM testing dependencies or broader component test harness work.
- Visual redesign of the Context Index page.

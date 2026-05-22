# Retrieval Preview Filter Test Review Guide

## Scope Summary

This PR adds lightweight regression coverage for Context Index retrieval preview source-type filters. It proves the dashboard preview request includes selected source types and that the API route returns results constrained by those filters.

## Change Map

### API Route Coverage

- Extends `apps/api/src/server.test.ts` to compare filtered retrieval behavior through `POST /api/context-index/retrieve`.
- Keeps the existing fixture reindex flow and chunk-detail checks intact.
- Verifies a source filter returns source chunks while a docs-only filter returns only docs chunks and records source-type filter skips.

### Dashboard Preview Contract

- Adds `buildContextRetrievalPreviewRequest` in `apps/web/src/views/ContextIndexView.tsx`.
- Uses that helper from the existing preview action so the view sends the same payload shape covered by tests.
- Adds `apps/web/src/views/ContextIndexView.test.ts` for selected-filter and empty-filter request shapes.

## Reviewer Focus Areas

- Confirm the regression stays focused on retrieval preview filter behavior.
- Confirm the view helper does not change UI behavior beyond centralizing the request payload construction.
- Confirm the server test proves result behavior, not only request validation.

## Known Non-Blockers And Expected Warnings

- `pnpm install --frozen-lockfile` reported the existing pnpm warning about ignored `esbuild` build scripts.
- No browser-level interaction test was added; this slice uses a view-level request contract test plus API route behavior coverage.

## Verification Commands And Results

- `pnpm --filter @signal-recycler/api test -- src/server.test.ts`
  - Result: passed, 22 files / 221 tests.
- `pnpm --filter @signal-recycler/web test -- src/views/ContextIndexView.test.ts`
  - Result: passed, 12 files / 61 tests.
- `pnpm --filter @signal-recycler/api type-check && pnpm --filter @signal-recycler/web type-check`
  - Result: passed.

## Explicit Out Of Scope

- API client error-shaping changes.
- Broader Context Index dashboard redesign.
- Browser-level end-to-end coverage.
- Retrieval algorithm changes.

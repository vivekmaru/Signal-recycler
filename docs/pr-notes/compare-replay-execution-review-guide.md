# Compare and Replay Execution Review Guide

## Scope Summary

This branch implements the Phase 4.5 residual tracked by `idea-1-1w8`: Session Detail compare and replay controls now call backed execution endpoints instead of remaining disabled placeholders.

The implementation is intentionally narrow:

- Replay creates a new session from a recorded user prompt artifact.
- Compare creates two new sessions for the same recorded prompt: one with Signal Recycler memory/context envelope enabled and one with it disabled.
- Compare is available only for owned-session adapters that use the memory envelope (`mock` and `codex_cli`).
- Sessions without recorded prompt artifacts return explicit 409 responses.

## Subsystem Change Map

- `packages/shared/src/index.ts`
  - Adds a small optional-adapter request schema shared by replay and compare endpoints.

- `apps/api/src/services/turnProcessor.ts`
  - Adds `memoryMode` support so callers can intentionally run an owned-session adapter without memory/context envelope injection.

- `apps/api/src/routes/sessions.ts`
  - Records the selected adapter on new user prompt events.
  - Adds `POST /api/sessions/:id/replay`.
  - Adds `POST /api/sessions/:id/compare`.
  - Derives replay/compare artifacts from recorded prompt events and adapter metadata.

- `apps/api/src/server.test.ts`
  - Covers replay success, missing-artifact replay rejection, compare with/without memory, and compare rejection for non-envelope adapters.

- `apps/web/src/api.ts`
  - Adds typed compare and replay client helpers.

- `apps/web/src/App.tsx`
  - Wires Session Detail compare/replay actions through the API and refreshes dashboard data after execution.

- `apps/web/src/views/SessionDetailView.tsx`
  - Enables Replay when a prompt artifact exists.
  - Enables Compare only for supported owned-session adapters.
  - Shows compare results in the existing Diff preview tab.

## Reviewer Focus Areas

- Confirm `without_memory` really skips memory and source context envelope construction for owned-session adapters.
- Confirm replay/compare child sessions preserve provenance through metadata (`replayOfSessionId`, `compareOfSessionId`, `compareMode`).
- Check that compare is correctly conservative for `default`/`codex_sdk` compatibility paths.
- Check that older sessions without adapter metadata still infer adapter from memory/context injection events when available.
- Review Session Detail button state and error handling for missing-artifact and unsupported-adapter sessions.

## Known Non-Blockers And Expected Warnings

- Compare does not render a file diff. It compares final responses and execution metadata because durable file-change artifacts are not implemented yet.
- Replay creates a new session and navigates to it; it does not mutate the original session.
- Compare creates two child sessions and leaves the user on the source session with an in-page result.
- Abort remains disabled because there is still no running-session abort API.

## Verification Commands And Results

- `pnpm --filter @signal-recycler/api test -- src/server.test.ts -t "replays a prior session|rejects replay|compares a prior prompt|rejects compare"`
  - Passed: 22 API test files loaded; targeted compare/replay tests passed.
- `pnpm type-check`
  - Passed across shared, CLI, API, and web packages.
- `pnpm test`
  - Passed: CLI 5 files / 32 tests, web 11 files / 56 tests, API 22 files / 215 tests.

Final pre-PR verification still to run before publishing:

- `pnpm build`
  - Passed: shared, CLI, API, and web production builds completed.
- Browser smoke of Session Detail compare/replay UI at `http://127.0.0.1:5173/sessions/session_63f748b5-1814-40b3-8aa5-bc3a2ddf7fbe`
  - Passed: page identity, non-blank render, no framework overlay, clean console, Compare action, Diff tab compare results, Replay action, replay-session navigation.
  - Mobile viewport check at `390x844`: no console errors; the existing desktop-shell horizontal overflow remains consistent with known P2 mobile navigation follow-up.
- `git diff --check`
  - Passed.

## Explicit Out Of Scope

- File-change artifact capture and visual diff rendering.
- Abort/cancel support for running sessions.
- Compare support for compatibility adapters that do not expose Signal Recycler-owned memory envelope control.
- Multi-turn replay semantics beyond using the latest recorded prompt artifact.

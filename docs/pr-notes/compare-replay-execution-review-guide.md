# Compare and Replay Execution Review Guide

## Scope Summary

This branch implements the Phase 4.5 residual tracked by `idea-1-1w8`: Session Detail compare and replay controls now call backed execution endpoints instead of remaining disabled placeholders.

The implementation is intentionally narrow:

- Replay creates a new session from a recorded user prompt artifact.
- Compare creates two new sessions for the same recorded prompt: one with Signal Recycler memory/context envelope enabled and one with it disabled.
- Compare is available only for owned-session adapters that use the memory envelope (`mock` and `codex_cli`).
- Compare child runs execute with learning disabled so exploratory compare runs do not create or auto-approve project memory.
- New run artifacts persist the resolved runtime adapter identity instead of an unstable `default` token when the registry can resolve it.
- Sessions without recorded prompt artifacts return explicit 409 responses.

## Subsystem Change Map

- `packages/shared/src/index.ts`
  - Adds a small optional-adapter request schema shared by replay and compare endpoints.

- `apps/api/src/services/turnProcessor.ts`
  - Adds `memoryMode` support so callers can intentionally run an owned-session adapter without memory/context envelope injection.
  - Adds a compare-only learning disable path so compare legs do not classify turns into durable memory candidates.

- `apps/api/src/routes/sessions.ts`
  - Records the resolved runtime adapter on new user prompt events when available.
  - Adds `POST /api/sessions/:id/replay`.
  - Adds `POST /api/sessions/:id/compare`.
  - Derives replay/compare artifacts from recorded prompt events and adapter metadata.
  - Resolves compare adapter identity before creating child sessions and stores terminal failure events on failed compare legs.

- `apps/api/src/app.ts` and `apps/api/src/services/agentAdapters.ts`
  - Expose the resolved default adapter in `/api/config` so the web UI can enable Compare accurately for historical `default` artifacts.

- `apps/api/src/server.test.ts`
  - Covers replay success, missing-artifact replay rejection, compare with/without memory, compare rejection for non-envelope adapters, resolved adapter artifacts, compare isolation from memory creation, and structured failure paths.

- `apps/web/src/api.ts`
  - Adds typed compare/replay client helpers and resolved default adapter config.

- `apps/web/src/App.tsx`
  - Wires Session Detail compare/replay actions through the API and refreshes dashboard data after execution.

- `apps/web/src/views/SessionDetailView.tsx`
  - Enables Replay when a prompt artifact exists.
  - Enables Compare only after resolving historical `default` artifacts through the API-advertised default adapter.
  - Shows compare results in the existing Diff preview tab.

## Reviewer Focus Areas

- Confirm `without_memory` really skips memory and source context envelope construction for owned-session adapters.
- Confirm compare legs do not create candidate rules or auto-approve durable memory.
- Confirm newly recorded prompt artifacts preserve resolved adapter identity for replay/compare reproducibility.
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

- `pnpm --filter @signal-recycler/api test -- src/server.test.ts -t "resolved default adapter|does not let compare legs|records the resolved adapter"`
  - Passed: targeted regression coverage for resolved default config, resolved run artifacts, and compare isolation from memory creation.
- `pnpm --filter @signal-recycler/web test -- src/lib/sessionRunPresenters.test.ts`
  - Passed: targeted presenter coverage for default-adapter compare support and legacy execution-event adapter inference.
- `pnpm --filter @signal-recycler/api test -- src/server.test.ts -t "replays a prior session|rejects replay|compares a prior prompt|rejects compare"`
  - Passed: 22 API test files loaded; targeted compare/replay tests passed.
- `pnpm test`
  - Passed: CLI 5 files / 32 tests, web 11 files / 59 tests, API 22 files / 221 tests.
- `pnpm type-check`
  - Passed across shared, CLI, API, and web packages.
- `pnpm build`
  - Passed: shared, CLI, API, and web production builds completed.
- `git diff --check`
  - Passed.
- Browser smoke of Session Detail compare/replay UI at `http://127.0.0.1:5173/sessions/session_63f748b5-1814-40b3-8aa5-bc3a2ddf7fbe`
  - Passed: page identity, non-blank render, no framework overlay, clean console, Compare action, Diff tab compare results, Replay action, replay-session navigation.
  - Mobile viewport check at `390x844`: no console errors; the existing desktop-shell horizontal overflow remains consistent with known P2 mobile navigation follow-up.

## Explicit Out Of Scope

- File-change artifact capture and visual diff rendering.
- Abort/cancel support for running sessions.
- Compare support for compatibility adapters that do not expose Signal Recycler-owned memory envelope control.
- Multi-turn replay semantics beyond using the latest recorded prompt artifact.

# Session Detail Compare Replay Browser Regression Review Guide

## Scope Summary

This branch implements Beads issue `idea-1-5yg`: add an automated browser smoke for the Session Detail Compare and Replay controls that were introduced in the compare/replay execution slice.

The implementation is intentionally narrow:

- Starts an isolated API server with a temporary smoke database.
- Starts the Vite web app on an isolated port.
- Seeds a mock adapter session through the API.
- Uses Playwright Chromium to click Compare, verify the rendered Diff tab result, click Replay, and verify navigation to the replay session.

## Subsystem Change Map

- `package.json`
  - Adds `pnpm smoke:compare-replay`.
  - Adds Playwright as the browser automation dependency for the root smoke script.

- `scripts/smoke-compare-replay.mjs`
  - Orchestrates isolated API and web servers.
  - Seeds approved memory plus a mock-run source session.
  - Verifies Compare is enabled, Compare renders with-memory and without-memory results, and Replay navigates to a new replay session.
  - Fails on browser console errors or warnings during the flow.

- `apps/web/vite.config.ts`
  - Makes the `/api` proxy target configurable through `SIGNAL_RECYCLER_API_URL`, preserving the existing `http://127.0.0.1:3001` default.

## Reviewer Focus Areas

- Confirm the smoke uses a temporary database and does not mutate local developer state.
- Confirm the test checks the rendered browser flow rather than only API contracts.
- Confirm the Vite proxy default remains unchanged for normal local development.
- Confirm Playwright is appropriate as a root dev dependency for smoke coverage.

## Known Non-Blockers And Expected Warnings

- The smoke runs outside `pnpm test` because it starts servers and launches a browser. It is intended as an explicit UI regression command.
- The smoke exercises Chromium only.
- The smoke validates response-level Diff tab rendering, not durable file-change diff artifacts. File-change artifacts remain tracked separately.

## Verification Commands And Results

- `pnpm smoke:compare-replay`
  - Passed: isolated API and web servers started, Compare rendered with-memory and without-memory results, Replay navigated to a new replay session.
- `pnpm test`
  - Passed: CLI 5 files / 32 tests, web 11 files / 59 tests, API 22 files / 221 tests.
- `pnpm type-check`
  - Passed across shared, CLI, API, and web packages.
- `pnpm build`
  - Passed: shared, CLI, API, and web production builds completed.
- `git diff --check`
  - Passed.

## Explicit Out Of Scope

- File-change artifact capture or file hunk rendering.
- Cross-browser smoke coverage.
- Adding the browser smoke to every default `pnpm test` run.

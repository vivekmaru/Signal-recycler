# Compare Child Workdir Isolation Review Guide

## Scope Summary

This slice implements local-first compare child workdir isolation for `idea-1-m9a`.

Compare child sessions now try to run each with-memory and without-memory leg in its own detached local Git worktree snapshot. This keeps file-change artifact hunk capture from being polluted by edits made by the other compare leg. If isolation cannot be established, compare still runs against the original workdir and records an explicit fallback event.

Explicitly out of scope: multi-turn compare/replay semantics, visual diff UI changes, and non-local/cloud snapshotting.

## Subsystem Change Map

- `apps/api/src/routes/sessions.ts`
  - Adds compare-leg workdir preparation before owned-session execution.
  - Uses `git worktree add --detach` from the source repository `HEAD` when the source workdir is clean.
  - Records `Compare workdir isolated` or `Compare workdir isolation unavailable` events on child sessions.
  - Runs the leg through `processTurn` with the leg-specific working directory.
  - Cleans temporary worktrees after the leg completes.

- `apps/api/src/server.test.ts`
  - Updates the compare file artifact regression so each mock adapter writes through `input.workingDirectory`.
  - Verifies both compare legs touching the same path capture independent hunks.
  - Verifies the original workdir remains clean and child sessions record isolation audit events.

## Reviewer Focus Areas

- Confirm compare leg workdirs are local Git snapshots, not network or cloud copies.
- Confirm fallback is explicit in child session events and does not block compare execution when isolation is unavailable.
- Confirm file-change artifacts are captured from the leg workdir that the adapter actually used.
- Confirm compare still disables learning and stays scoped to with-memory versus without-memory execution.
- Confirm temporary worktree cleanup is best effort and failures are logged without masking the compare result.

## Known Non-Blockers And Expected Warnings

- Dirty source workdirs intentionally fall back to the original directory to preserve the live baseline instead of silently comparing against a clean `HEAD` snapshot.
- Artifact metadata records the isolated workdir path used for capture even though the temporary worktree is cleaned up after the leg finishes.
- Compare remains single-turn and uses the latest recorded prompt artifact.

## Verification Commands And Results

- `pnpm --filter @signal-recycler/api test -- --runInBand src/server.test.ts -t "returns durable file-change artifacts for compare child sessions"`
  - Failed before implementation: the without-memory leg saw `answer.txt` as pre-existing dirty state from the with-memory leg.
- `pnpm --filter @signal-recycler/api exec vitest run src/server.test.ts src/services/fileChangeArtifacts.test.ts --runInBand`
  - Failed because Vitest 4.1.5 does not support `--runInBand`; rerun without that option.
- `pnpm --filter @signal-recycler/api exec vitest run src/server.test.ts src/services/fileChangeArtifacts.test.ts`
  - Passed: 2 test files, 93 tests.
- `pnpm --filter @signal-recycler/api type-check`
  - Passed.
- `pnpm type-check`
  - Passed across shared, CLI, API, and web packages.
- `git diff --check`
  - Passed.

## Explicit Out Of Scope

- Multi-turn replay or compare transcript semantics.
- Rendering file hunks differently in the web UI.
- Keeping durable per-leg filesystem snapshots after compare completion.
- Snapshotting dirty workdirs into isolated copies.

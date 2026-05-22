# File-Change Artifacts Review Guide

## Scope Summary

This branch implements `idea-1-tu6`: durable local file-change artifacts for Session Detail compare diff rendering.

The implementation is intentionally narrow:

- Adds a small shared artifact contract for file changes, changed files, and unified diff hunks.
- Records file-change artifact events for owned-session adapters (`mock` and `codex_cli`) when their run items report `file_change`.
- Captures best-effort hunk data from the local git workdir using `git diff HEAD -- <path>`.
- Returns artifacts in run, replay, and compare API results.
- Renders changed files and hunks under each compare leg in the Session Detail Diff tab.

## Subsystem Change Map

- `packages/shared/src/index.ts`
  - Adds `file_change_artifact` as an event category.
  - Adds `FileChangeArtifact`, changed-file, hunk, and line schemas.

- `apps/api/src/services/fileChangeArtifacts.ts`
  - Extracts `file_change` items from owned-session run results.
  - Persists durable artifact events with path, change kind, apply status, pre-run git status, and parsed hunk lines.
  - Falls back to path-only artifact records when hunk capture is unavailable.

- `apps/api/src/services/turnProcessor.ts`
  - Captures pre-run git status.
  - Records file-change artifacts after the owned-session turn response is persisted.
  - Includes `fileChangeArtifacts` in the returned run result.

- `apps/api/src/server.test.ts`
  - Adds compare coverage that mutates a real temp git repo and verifies hunk artifacts on with-memory and without-memory child sessions.

- `apps/api/src/services/fileChangeArtifacts.test.ts`
  - Covers unified diff parsing, durable artifact event persistence, and unavailable-hunk fallback.

- `apps/web/src/api.ts`
  - Adds `fileChangeArtifacts` to `RunResult`.

- `apps/web/src/views/SessionDetailView.tsx`
  - Renders artifact counts, changed file rows, capture status, and hunk lines in the compare Diff tab.

## Reviewer Focus Areas

- Confirm the artifact schema is small enough to remain auditable but complete enough for compare diff rendering.
- Confirm artifacts are recorded only for owned-session adapters with explicit `file_change` items.
- Confirm hunk capture degrades transparently when a path or workdir cannot produce a local git diff.
- Confirm compare responses include the child-session artifacts needed by the existing Diff tab.
- Review the UI for readability with long paths and wrapped diff lines.

## Known Non-Blockers And Expected Warnings

- Hunk capture is local git based. If a path already had dirty changes before the run, the artifact records `preRunStatus` and leaves hunks unavailable rather than mixing pre-existing user edits into agent-run hunks.
- Compare child sessions still share the same working directory. This branch renders durable artifacts for each child run but does not introduce isolated per-leg worktrees.
- Codex SDK `file_change` items provide path/kind/status only, so hunk data is reconstructed from the local workdir rather than copied from the SDK event.
- Large synthetic added-file hunks are capped to avoid storing huge file bodies in event metadata.

## Verification Commands And Results

- `pnpm --filter @signal-recycler/api test -- src/services/fileChangeArtifacts.test.ts`
  - Passed: API suite loaded 23 files / 225 tests.
- `pnpm --filter @signal-recycler/api type-check`
  - Passed.
- `pnpm --filter @signal-recycler/web type-check`
  - Passed.
- `pnpm --filter @signal-recycler/shared type-check`
  - Passed.
- `pnpm --filter @signal-recycler/web test`
  - Passed: 11 files / 59 tests.

## Explicit Out Of Scope

- Cloud artifact storage or retrieval-backed diff rendering.
- Multi-turn compare semantics.
- Isolated compare worktrees or automatic rollback between compare legs.
- Capturing file changes from adapters that do not emit `file_change` items.

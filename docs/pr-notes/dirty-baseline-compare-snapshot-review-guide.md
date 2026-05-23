# Dirty Baseline Compare Snapshot Review Guide

## Scope Summary

This slice implements Beads issue `idea-1-al9`: compare child sessions can now run from an isolated dirty-baseline snapshot when the source Git workdir has tracked edits and non-ignored untracked files.

The implementation keeps the existing clean detached Git worktree path, then adds a bounded local overlay for dirty source state: tracked changes are applied as a binary Git patch from `HEAD`, and untracked files are copied only when Git reports them through `ls-files --others --exclude-standard`. Ignored dependency/build folders are not copied into the compare worktree, and the source workdir is not mutated.

## Subsystem Change Map

- `apps/api/src/routes/sessions.ts`
  - Adds `git_worktree_overlay` as an explicit compare workdir strategy.
  - Applies tracked dirty source changes to the detached compare worktree with `git diff --binary HEAD --` plus `git apply`.
  - Copies non-ignored untracked files and directory entries into each compare worktree with parent directory creation and path-boundary checks.
  - Leaves ignored-only baselines on the existing original-workdir fallback path.
  - Preserves dirty-submodule and submodule-gitlink fallback rather than trying to snapshot nested repositories in this slice.
  - Restricts dirty-submodule checks to real submodule path keys, real submodule checkouts, and paths whose real location stays inside the source repo.

- `apps/api/src/server.test.ts`
  - Adds a regression test for dirty tracked files, dirty untracked files, and ignored cache output in the source workdir.
  - Verifies both compare legs receive separate isolated workdirs, see the dirty tracked/untracked baseline, omit ignored files, capture file-change artifacts, and leave the source status unchanged.
  - Keeps neighboring clean-worktree, untracked-directory, ignored-only, dirty-submodule, submodule-gitlink, and malformed-`.gitmodules` compare tests in place.

## Reviewer Focus Areas

- Confirm the overlay captures only the source changes Git can safely describe: tracked `HEAD` diff plus non-ignored untracked files and directory entries.
- Confirm ignored folders are not copied when a dirty overlay is available.
- Confirm ignored-only workdirs still fall back explicitly, preserving the previous conservative behavior for required ignored files like local `.env` fixtures.
- Confirm dirty submodules and submodule gitlink changes still fall back instead of being silently represented by an incomplete parent-repo patch.
- Confirm `.gitmodules` scanning ignores non-path keys, stale normal-directory entries, and symlinked paths that resolve outside the source repo before probing submodule status.
- Confirm compare audit events expose the selected strategy so reviewers can distinguish `git_worktree`, `git_worktree_overlay`, and `original_workdir`.
- Confirm temporary worktree cleanup remains best effort and the source workdir remains untouched.

## Known Non-Blockers And Expected Warnings

- Dirty submodule worktrees and submodule gitlink changes are still not snapshotted. They continue to use explicit original-workdir fallback because nested repository overlays need a separate design.
- Ignored-only baselines still fall back to the original workdir. The new overlay intentionally avoids copying ignored dependency/build folders, so this branch does not infer which ignored files are required runtime inputs.
- Overlay snapshots are temporary and are removed after the compare leg finishes; durable file-change artifacts remain the audit surface.
- Compare remains latest-prompt, single-turn compare/replay behavior.

## Verification Commands And Results

- `pnpm --filter @signal-recycler/api exec vitest run src/server.test.ts -t "isolates compare child sessions with dirty tracked and untracked source files"`
  - Failed before implementation: compare returned `502` because the adapter ran in the original dirty source workdir and saw the ignored cache file.
  - Passed after implementation: 1 test passed, 86 skipped.
- `pnpm --filter @signal-recycler/api exec vitest run src/server.test.ts -t "dirty tracked|ignored baseline|submodules have local changes|returns durable file-change artifacts"`
  - Passed after implementation: 4 tests passed, 83 skipped.
- `pnpm --filter @signal-recycler/api exec vitest run src/server.test.ts src/services/fileChangeArtifacts.test.ts`
  - Passed initially: 2 test files, 98 tests.
- `pnpm --filter @signal-recycler/api exec vitest run src/server.test.ts -t "submodule gitlinks|unsafe .gitmodules"`
  - Failed before review follow-up: submodule gitlink changes used overlay mode, and unsafe `.gitmodules` paths could force fallback from external repo state.
- `pnpm --filter @signal-recycler/api exec vitest run src/server.test.ts -t "submodules have local changes|submodule gitlinks|unsafe .gitmodules"`
  - Passed after review follow-up: 3 tests passed, 86 skipped.
- `pnpm --filter @signal-recycler/api exec vitest run src/server.test.ts src/services/fileChangeArtifacts.test.ts`
  - Passed after review follow-up: 2 test files, 100 tests.
- `pnpm --filter @signal-recycler/api exec vitest run src/server.test.ts -t "untracked directory|unsafe .gitmodules|non-path and non-submodule"`
  - Failed before second review follow-up: untracked directory entries and stale/non-path `.gitmodules` entries could force fallback to the original workdir.
  - Passed after second review follow-up: 3 tests passed, 88 skipped.
- `pnpm --filter @signal-recycler/api exec vitest run src/server.test.ts src/services/fileChangeArtifacts.test.ts`
  - Passed after second review follow-up: 2 test files, 102 tests.
- `pnpm --filter @signal-recycler/api type-check`
  - Passed.
- `pnpm type-check`
  - Passed across CLI, shared, API, and web packages.
- `git diff --check`
  - Passed.

## Explicit Out Of Scope

- Copying ignored dependency/build folders into compare snapshots.
- Inferring required ignored files such as `.env` versus disposable ignored output.
- Snapshotting dirty submodule internals.
- Retaining compare worktrees after child sessions complete.
- Multi-turn compare/replay transcript semantics.

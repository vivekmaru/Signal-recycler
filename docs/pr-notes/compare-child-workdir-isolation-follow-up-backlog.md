# Compare Child Workdir Isolation Follow-Up Backlog

## P1: Design Dirty-Baseline Snapshot Isolation

Residual risk: compare now falls back when the source workdir has local changes, ignored baseline files, or dirty submodules because a clean detached worktree would not preserve that live baseline.

Beads: `idea-1-al9`

Concrete next action: design a bounded local overlay or patch-application snapshot that can preserve dirty tracked changes, untracked files, required ignored files, and submodule worktree state without copying unnecessary dependency/build folders or mutating the source workdir.

## P2: Decide Whether Compare Snapshot Paths Should Be Durable

Residual risk: file-change artifacts include the isolated workdir path used during capture, but the temporary worktree is removed after the compare leg finishes.

Concrete next action: decide whether future audit flows need retained snapshots under `.signal-recycler/` or whether self-contained captured hunks are sufficient.

## P2: Add Focused Unit Coverage For Isolation Fallback Reasons

Residual risk: API coverage verifies successful same-path isolation, while fallback reasons are primarily protected by the non-git and missing-workdir compare tests continuing to execute.

Concrete next action: extract compare workdir preparation into a small service if fallback behavior grows, then add focused tests for missing Git, dirty source workdir, and cleanup failure paths.

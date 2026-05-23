# Dirty Baseline Compare Snapshot Follow-Up Backlog

## P1: Decide Required Ignored File Handling

Residual risk: dirty-overlay compare snapshots intentionally skip ignored files and directories, while ignored-only source workdirs still fall back to the original workdir to preserve required local inputs.

Beads: `idea-1-491`

Concrete next action: if compare users need ignored runtime files such as `.env`, design an explicit allowlist or manifest instead of copying broad ignored folders like `node_modules`, build output, or caches.

## P1: Design Dirty Submodule Snapshot Support

Residual risk: dirty submodules and local submodule gitlink changes still force original-workdir fallback because parent-repo patches do not safely represent nested repository working trees or local submodule commit pointer changes.

Beads: `idea-1-fx9`

Concrete next action: design a recursive submodule overlay that snapshots each dirty submodule or local submodule commit pointer into the matching compare worktree path, including cleanup and clear failure events.

## P2: Add Focused Unit Tests Around Compare Workdir Preparation

Residual risk: compare workdir preparation is still covered through API-level tests, which are realistic but slower and broader than a small helper-level suite.

Beads: `idea-1-dng`

Concrete next action: extract compare workdir preparation into a small service once it grows again, then cover clean worktree, dirty overlay, ignored-only fallback, dirty-submodule fallback, non-git fallback, and cleanup failure paths directly.

## P2: Decide Whether Snapshot Paths Need Durable Audit Records

Residual risk: compare events record the temporary working directory path, but the worktree is removed after execution.

Beads: `idea-1-al7`

Concrete next action: decide whether captured file-change artifacts are enough for auditability or whether future review flows need retained snapshots under `.signal-recycler/`.

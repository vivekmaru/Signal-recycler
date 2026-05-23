# File-Change Artifacts Follow-Up Backlog

## P1: Browser Regression For Rendered File Diff Artifacts

Residual risk: API and presenter-level checks prove artifact data is available, but there is not yet a browser smoke that clicks Compare and verifies rendered file hunks in the Diff tab.

Concrete next action: extend the compare/replay browser smoke to run a mock file-changing session and assert that the Diff tab shows changed file paths plus add/delete hunk lines.

## P2: Isolate Compare Child Workdirs For Cleaner File Diffs

Residual risk: compare child sessions still execute in the same local workdir. Durable artifacts are captured per child run, but hunks can be affected by pre-existing dirty state or by a previous compare leg touching the same path.

Concrete next action: design a local-first compare execution mode that snapshots or worktrees each compare leg, then records artifact hunks against that per-leg baseline.

Beads: `idea-1-m9a`

## P2: Add Richer Artifact Lookup APIs

Residual risk: artifacts are durable as session events and returned inline from run/compare results, but there is no dedicated artifact query endpoint for later deep-linking or cross-session browsing.

Concrete next action: add a focused read endpoint for file-change artifact events once the UI needs artifact permalinks or history outside the immediate compare result.

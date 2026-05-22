# Session Detail Compare Replay Browser Regression Follow-Up Backlog

## P1: Add Durable File-Change Artifacts For Diff Rendering

Residual risk: the browser smoke proves the current response-level Compare result renders, but the Diff tab still cannot show actual file changes because owned-session adapters do not persist durable file-change artifacts.

Beads: `idea-1-tu6`

Next action: define and implement a file-change artifact contract for owned-session adapters, then render changed files and hunks in the Session Detail Diff tab.

## P2: Add Cross-Browser Or CI Browser Matrix Coverage

Residual risk: the new smoke uses Playwright Chromium only and is not wired into the default test script.

Beads: `idea-1-9ha`

Next action: if browser regressions become frequent, add a CI/browser matrix decision and either wire this smoke into CI or add a second browser target.

## P2: Design Multi-Turn Compare And Replay Semantics

Residual risk: the browser smoke validates the current latest-prompt compare/replay behavior, not future full-session or selected-turn replay semantics.

Beads: `idea-1-m2p`

Next action: after owned-session transcript artifacts are durable, design compare/replay execution over a selected turn range or full session history.

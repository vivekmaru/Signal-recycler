# CI Browser Smoke Matrix Follow-Up Backlog

## P1: Add A Separate Baseline CI Workflow If The Repo Wants General Gates

Residual risk: this branch adds only focused browser-smoke CI. It does not create a general test, type-check, or build workflow.

Beads: `idea-1-4q0`

Concrete next action: decide whether Signal Recycler wants a separate lightweight baseline CI workflow for `pnpm test`, `pnpm type-check`, and `pnpm build`; keep it separate from the browser smoke if added.

## P2: Revisit Cross-Browser Coverage Only After Evidence

Residual risk: Chromium-only smoke will not catch browser-specific issues in Firefox or WebKit.

Beads: `idea-1-sil`

Concrete next action: if compare/replay or dashboard regressions prove browser-specific, add a small Playwright matrix for the affected smoke rather than making all CI broad by default.

## P2: Consider Scheduled Browser Smoke After The Flow Stabilizes

Residual risk: pull-request and manual-dispatch triggers do not catch environment drift on days with no PRs.

Beads: `idea-1-c8l`

Concrete next action: if the smoke becomes critical release evidence, add a low-frequency scheduled run, such as weekly, and keep the job Chromium-only unless evidence supports a broader matrix.

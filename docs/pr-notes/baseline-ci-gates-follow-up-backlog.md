# Baseline CI Gates Follow-Up Backlog

## P1: Decide Whether Lint Should Become A First-Class Gate

Residual risk: baseline CI now covers tests, type-check, and build, but there is no root `pnpm lint` script to run.

Concrete next action: if the repo adopts a lint command, add it as a separate baseline CI step and document expected warnings in the corresponding PR notes.

## P2: Revisit Matrix Coverage After Evidence

Residual risk: baseline CI runs one Ubuntu job on Node.js 25. It will not catch OS-specific or future Node-version drift.

Concrete next action: add an OS or Node matrix only after a real compatibility issue appears or the repo declares a broader support policy.

## P2: Consider Scheduled Baseline CI After Release Cadence Stabilizes

Residual risk: pull-request and manual-dispatch triggers do not detect dependency or hosted-runner drift on quiet days.

Concrete next action: add a low-frequency scheduled run only if Signal Recycler starts depending on periodic CI evidence outside pull requests.

# Phase 6 Vitest Compressor Follow-Up Backlog

## P0

- None.

## P1

- None.

## P2

- Add command-aware compressors for other high-volume failure families such as ESLint, Playwright, and package-manager install logs.
  - Next action: create separate Beads issues with fixtures and gold retained lines for each command family.
- Add raw-output references for compressed command output once JIT rehydration work starts.
  - Next action: design the raw-reference shape alongside Phase 7 so compression can remain deterministic while recoverability is auditable.

## Residual Risk

- Vitest reporter formats can vary across versions and options. This slice covers common `RUN`, `FAIL`, assertion, file-anchor, pnpm wrapper, and summary lines, but future reporter variants should be added as labeled fixtures rather than broadening regexes speculatively.

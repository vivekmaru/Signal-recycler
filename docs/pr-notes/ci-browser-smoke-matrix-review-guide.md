# CI Browser Smoke Matrix Review Guide

## Scope Summary

This branch implements Beads issue `idea-1-9ha`: decide the CI browser coverage shape for `pnpm smoke:compare-replay`.

The decision is intentionally narrow: run the existing compare/replay browser smoke in GitHub Actions on Chromium only. The repo does not currently have a broader CI shape or evidence that multi-browser failures are a recurring Signal Recycler risk, so this slice avoids adding a browser matrix by default.

## Subsystem Change Map

- `.github/workflows/browser-smoke.yml`
  - Adds the repo's first GitHub Actions workflow.
  - Installs pnpm dependencies from the lockfile.
  - Installs only the Playwright Chromium browser and system dependencies.
  - Runs `pnpm smoke:compare-replay` on pull requests to `main` and through manual dispatch.

- `scripts/smoke-compare-replay.mjs`
  - Normalizes ANSI escape sequences before parsing child-process URLs so CI color output does not hide the Vite server URL.

- `docs/pr-notes/ci-browser-smoke-matrix-review-guide.md`
  - Records the CI coverage decision, review focus, verification, and out-of-scope items.

- `docs/pr-notes/ci-browser-smoke-matrix-follow-up-backlog.md`
  - Records residual CI/browser-smoke risks without expanding this branch into a broad matrix.

## Reviewer Focus Areas

- Confirm Chromium-only coverage is the right default for the current smoke.
- Confirm the workflow installs only what the smoke needs instead of adding a broad browser matrix.
- Confirm pull-request plus manual-dispatch triggers are enough for this local-first smoke slice.
- Confirm `node-version: 25` matches the current repo requirement for `node:sqlite`.
- Confirm smoke-script URL parsing remains limited to CI process-output normalization and does not change the compare/replay assertions.

## Known Non-Blockers And Expected Warnings

- `pnpm install --frozen-lockfile` reports the existing pnpm warning about ignored `esbuild` build scripts.
- The workflow does not run `pnpm test`, `pnpm type-check`, or `pnpm build`; it is a focused browser-smoke workflow.
- The smoke remains Chromium-only. Cross-browser coverage should be added only if browser-specific regressions become a demonstrated recurring risk.

## Verification Commands And Results

- `pnpm install --frozen-lockfile`
  - Passed. Dependencies installed from the lockfile; pnpm reported the existing ignored `esbuild` build-script warning.
- `pnpm smoke:compare-replay`
  - Passed locally after CI-parser hardening. The smoke started isolated API and Vite servers, clicked Compare, verified the rendered Diff tab result, and replayed into a new session path.
- `ruby -e 'require "yaml"; YAML.load_file(".github/workflows/browser-smoke.yml"); puts "ok"'`
  - Passed.
- `git diff --check`
  - Passed.

## Explicit Out Of Scope

- Multi-browser Playwright matrix coverage.
- Adding compare/replay smoke to every local `pnpm test` run.
- Adding a broad repo CI suite for tests, type-check, build, evals, or other smoke commands.
- Changing compare/replay smoke assertions or navigation behavior.

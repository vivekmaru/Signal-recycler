# Baseline CI Gates Review Guide

## Scope Summary

This branch implements Beads issue `idea-1-4q0`: decide whether Signal Recycler should add lightweight baseline CI gates for `pnpm test`, `pnpm type-check`, and `pnpm build`.

Decision: add a separate `Baseline CI` workflow for the repo's normal verification floor. The existing `Browser Smoke` workflow remains focused on `pnpm smoke:compare-replay` so browser setup and baseline package gates stay independently reviewable and independently debuggable.

## Subsystem Change Map

- `.github/workflows/baseline-ci.yml`
  - Adds pull-request and manual-dispatch baseline gates.
  - Reuses the existing GitHub Actions setup shape from `browser-smoke.yml`: checkout, pnpm setup, Node.js 25, pnpm cache, and frozen-lockfile install.
  - Runs `pnpm test`, `pnpm type-check`, and `pnpm build` in separate steps.

- `.github/workflows/browser-smoke.yml`
  - Unchanged. It continues to run only `pnpm smoke:compare-replay`.

- `docs/pr-notes/baseline-ci-gates-review-guide.md`
  - Records the CI policy decision, change map, reviewer focus, verification, and explicit out-of-scope items.

- `docs/pr-notes/baseline-ci-gates-follow-up-backlog.md`
  - Records residual risks and future CI follow-ups without expanding this slice.

## Reviewer Focus Areas

- Confirm baseline gates should be separate from browser smoke rather than merged into `.github/workflows/browser-smoke.yml`.
- Confirm `node-version: 25` matches the repo's current `node:sqlite` requirement.
- Confirm the workflow stays lightweight: one Ubuntu job, no browser install, no matrix, no scheduled trigger.
- Confirm the gate order is appropriate for a pull-request baseline: tests, type-check, then build.

## Known Non-Blockers And Expected Warnings

- `pnpm install --frozen-lockfile` may report the existing pnpm warning about ignored `esbuild` build scripts.
- This branch does not add browser setup or Playwright installs to baseline CI; browser coverage remains in `Browser Smoke`.
- This branch does not add linting because the root `package.json` does not currently expose a `lint` script.

## Verification Commands And Results

- `pnpm install --frozen-lockfile`
  - Passed locally after the fresh worktree reported missing `node_modules`; dependencies were installed from the lockfile.
- `pnpm test`
  - Passed locally: CLI 5 files / 32 tests, web 13 files / 65 tests, API 23 files / 237 tests, shared package no-test pass.
- `pnpm type-check`
  - Passed locally across shared, CLI, API, and web packages.
- `pnpm build`
  - Passed locally across shared, CLI, API, and web packages; Vite produced the web production build.
- `ruby -e 'require "yaml"; YAML.load_file(".github/workflows/baseline-ci.yml"); YAML.load_file(".github/workflows/browser-smoke.yml"); puts "ok"'`
  - Passed locally.
- `git diff --check`
  - Passed locally.

## Explicit Out Of Scope

- Adding browser smoke steps to the baseline workflow.
- Adding `pnpm smoke:compare-replay` to `pnpm test`.
- Adding a CI matrix across Node versions, operating systems, package managers, or browsers.
- Adding linting or new package scripts.
- Changing compare workdir isolation, smoke assertions, or application code.

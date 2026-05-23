# Phase 6 Compressor Proof Harness Review Guide

## Scope Summary

This slice starts Phase 6 by turning the existing lightweight compressor eval into a fixture-backed proof harness. It does not add smarter command-specific compression yet; it defines the contract those compressor branches must satisfy.

## Subsystem Change Map

- `apps/api/src/evals/suites/compressorEval.ts`
  - Loads JSON fixtures from `fixtures/compressor-outputs/`.
  - Reports structured failed cases when the fixture directory is missing, unreadable, empty, or contains malformed/invalid fixtures.
  - Computes performance aggregates from executed compressor cases only, so fixture-load failures do not inject synthetic zeroes into reduction, retention, or latency metrics.
  - Measures reduction ratio, retained gold-line ratio, tokens saved, and per-fixture latency.
  - Emits suite-level averages, p95 latency, and Phase 6 target metrics.
- `apps/api/src/evals/suites/compressorEval.test.ts`
  - Covers fixture loading, reviewable gold-line loss failures, fixture-discovery precondition failures, parse failures, aggregate metric isolation, and target metric reporting.
- `fixtures/compressor-outputs/`
  - Adds the first reusable compressor proof fixtures.
- `docs/superpowers/plans/2026-05-23-phase-6-context-compressor-proof.md`
  - Captures the parallel Phase 6 workstream plan.

## Reviewer Focus Areas

- Confirm the fixture format is narrow enough for deterministic command-output compressors.
- Confirm gold-line loss failures are visible in `details.missingNeedles`.
- Confirm Phase 6 targets are reported as metrics without falsely claiming every future command family is already solved.
- Confirm the default fixtures remain local, deterministic, and free of network or model calls.

## Known Non-Blockers And Expected Warnings

- The default generic compressor is still simple head/tail compression. Command-family compressors land in separate branches.
- Runtime latency is measured around the local compression call only; it is intended as a deterministic local overhead signal.
- The harness does not integrate RTK as a dependency.

## Verification Commands And Results

- `pnpm install --frozen-lockfile`
  - Passed in the fresh worktree.
- `pnpm --filter @signal-recycler/api exec vitest run src/evals/suites/compressorEval.test.ts`
  - Failed before implementation because fixture loading and Phase 6 proof metrics were missing.
  - Passed after implementation.
- `pnpm --filter @signal-recycler/api eval`
  - Passed.
- `pnpm --filter @signal-recycler/api type-check`
  - Passed.
- `git diff --check`
  - Passed.
- Review follow-up: `pnpm --filter @signal-recycler/api exec vitest run src/evals/suites/compressorEval.test.ts`
  - Passed, 1 file and 7 tests.
- Review follow-up: `pnpm --filter @signal-recycler/api eval`
  - Passed.
- Review follow-up: `pnpm --filter @signal-recycler/api type-check`
  - Passed.
- Review follow-up: `git diff --check`
  - Passed.
- Review follow-up for PR #56 comments: `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts src/evals/suites/compressorEval.test.ts`
  - Passed, 2 files and 16 tests.
- Review follow-up for PR #56 comments: `pnpm --filter @signal-recycler/api eval`
  - Passed.
- Review follow-up for PR #56 comments: `pnpm --filter @signal-recycler/api type-check`
  - Passed.
- Review follow-up for PR #56 comments: `git diff --check`
  - Passed.
- Review follow-up for PR #56 TypeScript diagnostic comments: `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts src/evals/suites/compressorEval.test.ts`
  - Passed, 2 files and 17 tests.
- Review follow-up for PR #56 TypeScript diagnostic comments: `pnpm --filter @signal-recycler/api eval`
  - Passed.
- Review follow-up for PR #56 TypeScript diagnostic comments: `pnpm --filter @signal-recycler/api type-check`
  - Passed.
- Review follow-up for PR #56 TypeScript diagnostic comments: `git diff --check`
  - Passed.

## Explicit Out-Of-Scope Items

- Vitest-specific compression.
- TypeScript diagnostics compression.
- Runtime proxy integration changes.
- JIT rehydration or raw-output expansion.

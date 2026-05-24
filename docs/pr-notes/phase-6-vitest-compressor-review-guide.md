# Phase 6 Vitest Compressor Review Guide

## Scope Summary

Implements Beads issue `idea-1-bc6`: a deterministic command-aware compressor for noisy Vitest and pnpm test output. The slice preserves failed test names, assertion messages, file anchors, pnpm workspace wrappers, and summary counts while dropping repetitive passing/noisy lines.

This is a focused Phase 6 compressor slice rebased on current `main`, after PR #56's proof harness landed. It extends the harness fixtures from that work but does not change raw-output rehydration, dashboard UI, or owned-session routing.

## Change Map

- `apps/api/src/compressor.ts`
  - Adds a Vitest/pnpm-test detection path before the existing generic head/tail compressor.
  - Keeps actionable signal lines: `RUN`, `FAIL`, failed test markers, assertion/error messages, test file anchors, pnpm recursive failure wrappers, workspace path anchors, and summary count lines.
  - Matches signals through ANSI color codes while preserving original output text.
  - Restricts pnpm recursive test handling to Vitest-marked output or explicit `vitest` commands.
  - Preserves broader JavaScript `*Error:` headlines and Node coded error forms such as `TypeError [ERR_*]: ...`.
  - Requires recursive pnpm fallback detection to see `vitest` as an executable/path token, so package names such as `@org/vitest-utils` do not route non-test output through the Vitest line filter.
  - Avoids generic head/tail fallback after output has been identified as Vitest-class output; if line-aware compression is not worthwhile, it keeps the original text.
  - Replaces omitted passing/noisy runs with deterministic line-count markers.
  - Falls back to the existing generic compressor for non-Vitest noisy outputs.
- `apps/api/src/compressor.test.ts`
  - Adds red-green coverage for Vitest failures hidden in the middle of long output.
  - Adds pnpm recursive failure wrapper coverage, including the workspace path anchor.
  - Adds review-follow-up coverage for ANSI output, production stack frames, assertion diffs, broad error headlines, Node coded errors, non-Vitest pnpm test output, passing-title matcher false positives, and safe no-compression fallback for low-savings Vitest output.
- `apps/api/src/evals/suites/compressorEval.ts`
  - Uses the PR #56 JSON fixture harness and Phase 6 metrics for reduction ratio, gold retention, and p95 latency.
- `apps/api/src/evals/suites/compressorEval.test.ts`
  - Keeps proof-harness metric coverage and checks the default fixture suite includes the Vitest/pnpm cases.
- `fixtures/compressor-outputs/*.json`
  - Adds deterministic JSON fixtures for middle-of-output Vitest failures and pnpm recursive test wrappers.

## Reviewer Focus Areas

- Confirm the retained-line patterns preserve enough failure context for real Vitest review loops.
- Confirm omitted-line markers are deterministic and not too chatty.
- Confirm non-test outputs still use the generic safe fallback.
- Confirm this branch layers cleanly on the merged PR #56 proof harness.

## Known Non-Blockers And Expected Warnings

- `pnpm install --frozen-lockfile` reported the existing ignored `esbuild` build-script warning.
- The line-aware compressor currently targets Vitest/pnpm test output only. Additional command families should be separate Phase 6 slices.
- Compression stores only the compressed text in this slice; raw-output references remain future Phase 7/JIT rehydration work.

## Verification Commands And Results

- Red test run before implementation: `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts src/evals/suites/compressorEval.test.ts` failed as expected because the generic compressor dropped `FAIL src/math.test.ts > calculator > adds rounded totals` and the compressor eval reported `fail`.
- Red pnpm wrapper test before anchor fix: `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts -t "preserves pnpm recursive test failure wrappers"` failed as expected because `/repo/apps/api:` was omitted.
- Rebase verification: this branch was rebased onto current `upstream/main` after PR #56 merged.
- `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts src/evals/suites/compressorEval.test.ts` - passed, 2 files and 25 tests.
- `pnpm --filter @signal-recycler/api eval` - passed. Compressor eval reported `compressor_reduction_ratio_avg=0.719`, `compressor_gold_retention_ratio_avg=1`, and `compressor_p95_latency_ms=1.073`.
- `pnpm --filter @signal-recycler/api type-check` - passed.
- `git diff --check` - passed.
- Review follow-up for PR #57 comments: `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts src/evals/suites/compressorEval.test.ts` - passed, 2 files and 24 tests.
- Review follow-up for PR #57 comments: `pnpm --filter @signal-recycler/api eval` - passed.
- Review follow-up for PR #57 comments: `pnpm --filter @signal-recycler/api type-check` - passed.
- Review follow-up for PR #57 comments: `git diff --check` - passed.
- Main-conflict rebase follow-up: `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts src/evals/suites/compressorEval.test.ts` - passed, 2 files and 25 tests.
- Main-conflict rebase follow-up: `pnpm --filter @signal-recycler/api eval` - passed. Compressor eval reported `compressor_reduction_ratio_avg=0.772`, `compressor_gold_retention_ratio_avg=1`, and `compressor_p95_latency_ms=2.005`.
- Main-conflict rebase follow-up: `pnpm --filter @signal-recycler/api type-check` - passed.
- Main-conflict rebase follow-up: `git diff --check` - passed.
- Review follow-up for pnpm vitest-like package names: `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts src/evals/suites/compressorEval.test.ts` - passed, 2 files and 26 tests.
- Review follow-up for pnpm vitest-like package names: `pnpm --filter @signal-recycler/api eval` - passed. Compressor eval reported `compressor_reduction_ratio_avg=0.772`, `compressor_gold_retention_ratio_avg=1`, and `compressor_p95_latency_ms=2.075`.
- Review follow-up for pnpm vitest-like package names: `pnpm --filter @signal-recycler/api type-check` - passed.
- Review follow-up for pnpm vitest-like package names: `git diff --check` - passed.

## Explicit Out Of Scope

- Changes beyond the merged Phase 6 proof-harness surface.
- Raw-output storage and rehydration.
- Dashboard display of compressed-output savings.
- Additional command families beyond Vitest/pnpm test output.

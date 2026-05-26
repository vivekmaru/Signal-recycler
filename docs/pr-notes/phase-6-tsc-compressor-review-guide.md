# Phase 6 TypeScript Diagnostics Compressor Review Guide

## Scope Summary

Adds a deterministic compressor path for TypeScript `tsc` diagnostic output. The compressor retains canonical diagnostic lines and summary counts while removing repeated source-frame context from long command output.

Follow-up `idea-1-kzy` validated the compressor against real non-TTY `tsc` output from a temporary failing TypeScript project. That output was diagnostic-only, with canonical `path(line,column): error TSxxxx: message` lines and no `Found N errors...` summary, so the safe behavior is to leave it uncompressed instead of letting the generic head/tail compressor drop middle diagnostics.

This branch has been rebased onto `feat/phase-6-compressor-proof-harness` / PR #56 and uses the proof-harness JSON fixture layout.

## Change Map

- `apps/api/src/compressor.ts`
  - Detects canonical `path(line,column): error TSxxxx: message` and warning diagnostic lines.
  - Preserves every TypeScript diagnostic line verbatim.
  - Preserves indented TypeScript continuation diagnostics, such as overload-specific causes under `TS2769`.
  - Drops pretty source-frame lines and caret guides from compressed output.
  - Preserves `Found N errors...` summary count lines verbatim.
  - Lets Vitest/pnpm test output use its command-specific compressor even when a test failure includes TypeScript diagnostic text.
  - Uses the TypeScript-specific compressor before the existing generic head/tail noisy-output compressor for non-Vitest output.
  - Keeps the existing minimum net-savings gate before accepting compressed output.
  - Blocks generic fallback for diagnostic-only TypeScript output when TypeScript-specific compression is not worth applying.
- `apps/api/src/compressor.test.ts`
  - Adds a regression test for multi-diagnostic `tsc` output where the generic compressor would drop middle diagnostics.
  - Adds review-follow-up coverage for continuation diagnostics while still dropping pretty source-frame blocks.
  - Adds real-output regression coverage for diagnostic-only `tsc` output that should remain uncompressed and fully retained.
  - Adds PR #60 review-follow-up coverage for Vitest output containing TypeScript diagnostics.
- `apps/api/src/evals/suites/compressorEval.ts`
  - Keeps the proof-harness fixture loader and Phase 6 metrics for reduction ratio, gold retention, latency, and target thresholds.
  - Reports reduction average over compression-expected cases so no-compress negative controls do not dilute the compression gate.
- `fixtures/compressor-outputs/tsc-diagnostics.json`
  - Adds a deterministic `tsc-diagnostics` fixture with location, code, message, continuation, and summary retention needles.
- `fixtures/compressor-outputs/tsc-diagnostic-only-real-output.json`
  - Adds a fixture-backed regression for observed real `tsc` output with only diagnostic lines and no source-frame noise.
- `apps/api/src/evals/suites/compressorEval.test.ts`
  - Proves the compressor eval suite includes passing TypeScript diagnostics retention cases using the fixture loader.

## Reviewer Focus Areas

- Confirm the diagnostic regex is appropriately narrow for TypeScript CLI output.
- Confirm the compressed output remains reviewable enough for agents to act on compiler failures.
- Confirm the generic compressor fallback behavior is unchanged for non-`tsc` noisy output.
- Confirm summary counts remain visible for Phase 6 audit/proof work.
- Confirm diagnostic-only TypeScript output bypasses generic compression and keeps middle diagnostics.
- Confirm mixed Vitest output with embedded TypeScript diagnostics remains eligible for Vitest compression.

## Known Non-Blockers And Expected Warnings

- The compressor currently preserves canonical one-line `tsc` diagnostics, indented continuation details, and `Found N errors...` summaries. Diagnostic-only real `tsc` output is intentionally left uncompressed when there is no meaningful noise to remove. Richer compiler formats can be added later if they show up in the proof harness.
- `warning TSxxxx` is accepted by the parser even though the current regression fixture uses `error TSxxxx`.
- Dependency install in this worktree printed the existing pnpm warning about ignored `esbuild` build scripts.

## Verification Commands And Results

- Red: `pnpm --dir apps/api exec vitest run src/compressor.test.ts` failed before implementation because generic compression dropped the middle `src/components/CheckoutPanel.tsx(58,15)` diagnostic.
- Red: `pnpm --dir apps/api exec vitest run src/evals/suites/compressorEval.test.ts` failed before the eval case was registered because `compressor.tsc-diagnostics` was missing.
- `pnpm --dir apps/api exec vitest run src/compressor.test.ts` - passed after latest rebase; 1 file, 6 tests.
- `pnpm --dir apps/api exec vitest run src/evals/suites/compressorEval.test.ts` - passed after latest rebase; 1 file, 7 tests.
- `pnpm --filter @signal-recycler/api eval` - passed; report written under `.signal-recycler/evals/latest.*`.
- `pnpm --filter @signal-recycler/api type-check` - passed.
- `git diff --check` - passed.
- Review follow-up: `pnpm --dir apps/api exec vitest run src/compressor.test.ts` - passed, 1 file and 6 tests.
- Review follow-up: `pnpm --dir apps/api exec vitest run src/evals/suites/compressorEval.test.ts` - passed, 1 file and 7 tests.
- Review follow-up: `pnpm --filter @signal-recycler/api eval` - passed.
- Review follow-up: `pnpm --filter @signal-recycler/api type-check` - passed.
- Review follow-up: `git diff --check` - passed.
- `idea-1-kzy` red regression: `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts -t "does not fall back to generic compression for diagnostic-only TypeScript output"` failed before the fix because generic compression was applied and middle diagnostics were truncated.
- `idea-1-kzy` fixture red regression: `pnpm --filter @signal-recycler/api exec vitest run src/evals/suites/compressorEval.test.ts -t "keeps the default compressor suite tied to phase 6 thresholds"` failed before metric adjustment because the new no-compress fixture lowered the reduction aggregate to `0.643`.
- Real-output proof replay: temporary failing TypeScript project produced 10,602 bytes of `tsc` diagnostics, status `2`, canonical `path(line,column): error TSxxxx: message` lines, and no summary line. Replaying that captured output through `runCompressorEval` with `shouldCompress: false` passed with 3/3 retained diagnostics, 0% reduction, and sub-1 ms latency.
- `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts src/evals/suites/compressorEval.test.ts` - passed, 2 files and 27 tests.
- `pnpm --filter @signal-recycler/api eval` - passed. Compressor eval reported `compressor_reduction_ratio_avg=0.965`, `compressor_gold_retention_ratio_avg=1`, and `compressor_p95_latency_ms=2.065`.
- `pnpm --filter @signal-recycler/api type-check` - passed.
- `git diff --check` - passed.
- PR #60 review follow-up red: `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts -t "keeps Vitest output compressible"` failed before the fix because TypeScript routing captured mixed Vitest output and dropped the `FAIL` line.
- PR #60 review follow-up: `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts -t "keeps Vitest output compressible"` - passed.
- PR #60 review follow-up: `pnpm --filter @signal-recycler/api exec vitest run src/compressor.test.ts src/evals/suites/compressorEval.test.ts` - passed, 2 files and 28 tests.
- PR #60 review follow-up: `pnpm --filter @signal-recycler/api eval` - passed.
- PR #60 review follow-up: `pnpm --filter @signal-recycler/api type-check` - passed.
- PR #60 review follow-up: `git diff --check` - passed.

## Integration Notes

- The branch is based on `feat/phase-6-compressor-proof-harness`, so PR #56 should merge first or this PR should target that branch.
- If the proof harness adds real compiler output that differs from canonical one-line diagnostics, add those examples as fixture-backed retained-needle cases rather than broadening this parser speculatively.
- No-compress fixtures are useful retention guards, but reduction targets should be interpreted over cases where compression is expected.

## Explicit Out Of Scope

- Proof-harness wiring.
- Context rehydration or decompression.
- Non-TypeScript command-family compressors.
- Cloud sync, multi-agent, or owned-session behavior.

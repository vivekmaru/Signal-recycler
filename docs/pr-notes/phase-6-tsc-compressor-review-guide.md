# Phase 6 TypeScript Diagnostics Compressor Review Guide

## Scope Summary

Adds a deterministic compressor path for TypeScript `tsc` diagnostic output. The compressor retains canonical diagnostic lines and summary counts while removing repeated source-frame context from long command output.

This branch has been rebased onto `feat/phase-6-compressor-proof-harness` / PR #56 and uses the proof-harness JSON fixture layout.

## Change Map

- `apps/api/src/compressor.ts`
  - Detects canonical `path(line,column): error TSxxxx: message` and warning diagnostic lines.
  - Preserves every TypeScript diagnostic line verbatim.
  - Preserves indented TypeScript continuation diagnostics, such as overload-specific causes under `TS2769`.
  - Drops pretty source-frame lines and caret guides from compressed output.
  - Preserves `Found N errors...` summary count lines verbatim.
  - Uses the TypeScript-specific compressor before the existing generic head/tail noisy-output compressor.
  - Keeps the existing minimum net-savings gate before accepting compressed output.
- `apps/api/src/compressor.test.ts`
  - Adds a regression test for multi-diagnostic `tsc` output where the generic compressor would drop middle diagnostics.
  - Adds review-follow-up coverage for continuation diagnostics while still dropping pretty source-frame blocks.
- `apps/api/src/evals/suites/compressorEval.ts`
  - Keeps the proof-harness fixture loader and Phase 6 metrics for reduction ratio, gold retention, latency, and target thresholds.
- `fixtures/compressor-outputs/tsc-diagnostics.json`
  - Adds a deterministic `tsc-diagnostics` fixture with location, code, message, continuation, and summary retention needles.
- `apps/api/src/evals/suites/compressorEval.test.ts`
  - Proves the compressor eval suite includes a passing TypeScript diagnostics retention case using the fixture loader.

## Reviewer Focus Areas

- Confirm the diagnostic regex is appropriately narrow for TypeScript CLI output.
- Confirm the compressed output remains reviewable enough for agents to act on compiler failures.
- Confirm the generic compressor fallback behavior is unchanged for non-`tsc` noisy output.
- Confirm summary counts remain visible for Phase 6 audit/proof work.

## Known Non-Blockers And Expected Warnings

- The compressor currently preserves canonical one-line `tsc` diagnostics, indented continuation details, and `Found N errors...` summaries. Richer compiler formats can be added later if they show up in the proof harness.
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

## Integration Notes

- The branch is based on `feat/phase-6-compressor-proof-harness`, so PR #56 should merge first or this PR should target that branch.
- If the proof harness adds real compiler output that differs from canonical one-line diagnostics, add those examples as fixture-backed retained-needle cases rather than broadening this parser speculatively.

## Explicit Out Of Scope

- Proof-harness wiring.
- Context rehydration or decompression.
- Non-TypeScript command-family compressors.
- Cloud sync, multi-agent, or owned-session behavior.

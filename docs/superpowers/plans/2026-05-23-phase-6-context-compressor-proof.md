# Phase 6 Context Compressor Proof Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Phase 6 proof spine for deterministic command-output compression, then add focused command-family compressors in parallel branches.

**Architecture:** The compressor eval owns the proof contract. JSON fixtures under `fixtures/compressor-outputs/` define command output, retained gold lines, expected compression behavior, minimum reduction ratio, and latency budget. Command-family branches add deterministic compressors that must satisfy this shared fixture contract.

**Tech Stack:** TypeScript, Vitest, existing Signal Recycler eval report primitives, JSON fixtures.

---

### Task 1: Add Compressor Proof Harness

**Files:**
- Modify: `apps/api/src/evals/suites/compressorEval.ts`
- Create: `apps/api/src/evals/suites/compressorEval.test.ts`
- Create: `fixtures/compressor-outputs/zero-errors.json`
- Create: `fixtures/compressor-outputs/vitest-tail-error.json`

- [x] **Step 1: Write failing eval tests**

Run:

```bash
pnpm --filter @signal-recycler/api exec vitest run src/evals/suites/compressorEval.test.ts
```

Expected before implementation: fail because `runCompressorEval` does not load fixture files, report gold-retention metrics, or expose Phase 6 target metrics.

- [x] **Step 2: Implement fixture-backed eval contract**

Implementation requirements:

- Load sorted `.json` files from `fixtures/compressor-outputs/`.
- Support `output` strings and compact `outputParts` arrays.
- For every fixture, run `compressHistory` against the declared `inputType`.
- Report case metrics for `compression_reduction_ratio`, `compressor_gold_retention_ratio`, `compressor_latency_ms`, and `tokens_saved`.
- Report suite metrics for average reduction, average gold retention, p95 latency, and the Phase 6 targets: `0.7`, `0.95`, and `20ms`.

- [x] **Step 3: Verify targeted tests pass**

Run:

```bash
pnpm --filter @signal-recycler/api exec vitest run src/evals/suites/compressorEval.test.ts
```

Expected after implementation: pass.

- [ ] **Step 4: Verify eval and type-check**

Run:

```bash
pnpm --filter @signal-recycler/api eval
pnpm --filter @signal-recycler/api type-check
git diff --check
```

Expected: all pass.

### Task 2: Add Vitest / pnpm Test Compressor

**Files:**
- Modify: `apps/api/src/compressor.ts`
- Modify: `apps/api/src/compressor.test.ts`
- Modify or add: `fixtures/compressor-outputs/*.json`
- Create: `docs/pr-notes/phase-6-vitest-compressor-review-guide.md`
- Create: `docs/pr-notes/phase-6-vitest-compressor-follow-up-backlog.md`

- [ ] **Step 1: Add failing tests**

Add tests that prove failed test names, assertion messages, stack/file anchors, and summary counts remain after compression.

- [ ] **Step 2: Implement deterministic Vitest compression**

Add a focused command-output strategy that preserves Vitest failure signal and drops repetitive passing/noisy output.

- [ ] **Step 3: Verify**

Run targeted compressor tests, the compressor eval, API type-check, and `git diff --check`.

### Task 3: Add TypeScript Diagnostics Compressor

**Files:**
- Modify: `apps/api/src/compressor.ts`
- Modify: `apps/api/src/compressor.test.ts`
- Modify or add: `fixtures/compressor-outputs/*.json`
- Create: `docs/pr-notes/phase-6-tsc-compressor-review-guide.md`
- Create: `docs/pr-notes/phase-6-tsc-compressor-follow-up-backlog.md`

- [ ] **Step 1: Add failing tests**

Add tests that prove diagnostic file path, line/column, TS error code, diagnostic message, and summary counts remain after compression.

- [ ] **Step 2: Implement deterministic tsc compression**

Add a focused command-output strategy that groups diagnostics without removing actionable compiler errors.

- [ ] **Step 3: Verify**

Run targeted compressor tests, the compressor eval, API type-check, and `git diff --check`.

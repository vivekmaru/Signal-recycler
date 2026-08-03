# Phase 7 JIT Rehydration Review Guide

## Scope Summary

Scope anchor: Phase 7 requires original source or documentation excerpts to be
rehydrated when previously pruned context later becomes relevant to a touched
path or symbol. It also requires a fixture task-success gain without increasing
the total token budget, plus an audit trail describing the decision, origin,
and raw material.

This branch adds bounded, local context-index rehydration to the owned-session
context envelope. Phase 8 cloud sync is explicitly deferred.

## Change Map

### Shared event contract

- `packages/shared/src/index.ts` adds the `context_rehydration` timeline event
  category.

### API rehydration and audit path

- `apps/api/src/services/contextEnvelope.ts` identifies context-index chunks
  that were skipped for budget, then rehydrates a focused excerpt when the
  later prompt names the chunk's path or symbol. Path hints preserve literal
  case, support Windows drive/separator forms, quoted paths containing spaces,
  and absolute paths relativized against the configured workdir. Relativized
  paths require exact project-relative matches, and exact path candidates use
  indexed lookup before bounded symbol scans. Unresolved absolute hints are
  skipped instead of suffix-matched.
- The selector uses identifier-boundary matching, preserves late prompt symbols,
  focuses excerpts on bounded symbol occurrences, promotes explicit path/symbol
  candidates that fall outside lexical top-k, requires exact relative-path
  matches, reserves budget for those candidates, applies one shared cap to
  path and symbol promotion work, and isolates timeline audit write failures
  from the primary envelope response.
- Symbol hints include JavaScript private/dollar-prefixed identifiers, while
  explicit candidate scans reuse precompiled boundary matchers.
- Rehydrated excerpts share the remaining source-context character budget and
  retain source type, path, line range, hash, and indexed timestamp as raw
  references. The audit event stores provenance and matching metadata, while
  the injected excerpt stays out of the persisted event payload.
- `apps/api/src/services/turnProcessor.ts` exposes the optional
  `SIGNAL_RECYCLER_CONTEXT_REHYDRATION_CHAR_LIMIT` cap.
- `apps/api/src/evals/suites/rehydrationEval.ts` proves the fixture result and
  emits the Phase 7 metrics. Each eval case now owns an isolated context index,
  so same-project/same-path fixtures cannot overwrite one another; its per-case
  event stores and index store are closed on both success and failure paths.

### Dashboard audit surface

- `apps/web/src/lib/eventPresenters.ts`, `apps/web/src/components/Timeline.tsx`,
  `apps/web/src/views/DashboardView.tsx`, and
  `apps/web/src/views/SessionDetailView.tsx` group, style, filter, and display
  rehydration metadata.
- Session execution inference recognizes rehydration as an adapter-owned
  execution artifact.

## Reviewer Focus Areas

1. Confirm only fresh, locally indexed source or documentation chunks can be
   rehydrated.
2. Confirm the rehydrated excerpt cannot exceed the remaining total-context
   character budget, and that explicit path/symbol candidates are recovered
   even when lexical top-k or earlier injected chunks would otherwise hide them.
3. Confirm the rehydration event includes its decision reason and immutable
   source provenance (`path`, line range, hash, and indexed time).
4. Confirm retrieval titles and bodies report post-budget selected/skipped
   counts consistently with their metadata.
5. Confirm the Session Detail view renders source, count, token delta, and
   raw-reference metadata without treating the event as a normal agent reply.
6. Confirm a failed timeline audit write does not discard an otherwise usable
   rehydrated prompt.
7. Confirm exact-path promotion cannot bypass the shared bounded promotion
   work, and that eval close failures are reported after a successful case.

## Verification

Run from the repository root:

```bash
pnpm test
pnpm type-check
pnpm build
pnpm --filter @signal-recycler/api eval
git diff --check
```

Results on 2026-08-03:

- `pnpm test`: passed (32 CLI, 297 API, and 70 web tests).
- `pnpm type-check`: passed for all workspaces.
- `pnpm build`: passed for all workspaces.
- API eval: passed, including `rehydration_task_success_delta=1`,
  `rehydration_token_budget_delta=0`, and `rehydration_audit_events=1`. The
  fixture compares a deterministic simulated task output and equivalent
  baseline/rehydrated context runs against the same 180-character budget.
- The existing Node `DEP0205` deprecation warning appears during web and eval
  execution; it does not fail a command.

## Known Non-Blockers

- Matching is deterministic lexical path/symbol matching, not AST-aware symbol
  resolution.
- Rehydration is reconstructed from the current local context index rather
  than a durable cross-turn table of every prior pruning decision.
- Browser-level coverage of a live rehydration event remains manual; presenter
  and API contracts are covered by automated tests.
- The local Node runtime emits `DEP0205` during web and eval execution; this is
  tracked in the follow-up backlog as dependency/runtime cleanup.

## Explicitly Out Of Scope

- Phase 8 cloud sync.
- Vector or hybrid retrieval and reranking.
- Raw command-output decompression and persistent compressor references.
- Multi-agent coordination and richer multi-turn runtime semantics.

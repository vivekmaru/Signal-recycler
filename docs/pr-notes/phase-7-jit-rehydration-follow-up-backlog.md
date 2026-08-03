# Phase 7 JIT Rehydration Follow-Up Backlog

This backlog contains work intentionally deferred after the Phase 7 review
fixes. The reviewed correctness issues around explicit candidate recovery,
absolute paths, budget reservation, shared path/symbol promotion limits, and
eval isolation are implemented in the branch and are not deferred here.

## P0

No known Phase 7 blockers remain.

## P1

No P1 follow-up was identified during implementation or verification.

## P2

### Durable cross-turn pruning references

Beads: `idea-1-cnd`

Current rehydration deliberately derives its decision from fresh local
context-index retrieval. It does not persist a separate record of every chunk
that was previously budget-pruned.

Concrete next action: define expiry and invalidation semantics, then add a
bounded pruning-reference record only if real multi-turn runs show that lexical
matching loses needed context.

### Language-aware symbol targeting

Beads: `idea-1-uv8`

Symbol matching is lexical and intentionally local-first. It can be made more
precise for languages with reliable parsers.

Concrete next action: evaluate parser-backed symbol ranges for TypeScript
fixtures and compare their task-success and token impact against the current
deterministic matcher.

### Live browser smoke coverage

Beads: `idea-1-8zh`

The dashboard presenters are tested, but a browser test does not yet create a
session that displays a real `context_rehydration` timeline event.

Concrete next action: add a focused browser smoke fixture that opens Session
Detail and asserts the provenance block for a rehydrated source excerpt.

### Node module registration deprecation warning

Beads: `idea-1-gr1`

Web tests, the web build, and the local eval command currently emit Node's
`DEP0205` warning for the runtime module registration API. It is non-blocking
for Phase 7, but should not be allowed to become a failing warning in CI.

Concrete next action: identify the dependency or loader that registers the
deprecated hook, upgrade or replace it, and verify the warning-free workspace
test and eval commands.

### Phase 8 prerequisites

The only prerequisite identified for the deferred Phase 8 cloud-sync arc is
durable, invalidatable cross-turn pruning provenance; it is tracked by
`idea-1-cnd` above. No cloud-sync implementation is part of this branch.

Concrete next action: resolve the expiry, invalidation, and local-first storage
contract for `idea-1-cnd` before planning any Phase 8 synchronization work.

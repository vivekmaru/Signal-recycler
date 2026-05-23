# Agent Instructions

## Project Direction

Signal Recycler is a local-first memory runtime and context control plane for coding agents and agentic apps.

Core priorities, in order:

1. Correctness improvement.
2. Transparent auditability.
3. Cost and latency reduction.

Signal Recycler remains the runtime source of truth for memory. `AGENTS.md` and `CLAUDE.md` compatibility blocks are export/import surfaces for agents that do not yet integrate directly with Signal Recycler.

## Working Rules

- Keep changes scoped to the current task.
- Prefer existing repo patterns over new abstractions.
- Do not claim retrieval, context indexing, cloud sync, or owned-session behavior exists unless it is implemented and verified.
- For phase work, treat the explicit phase heading and success criteria in `docs/validation-roadmap.md` as the binding scope. Long-term product direction can inform design, but it must not rename, expand, or reorder the current phase without user approval.
- Name phase branches from the explicit phase title, not from future-phase architecture terms. Example: Phase 3 "Retrieval Before More Memory Creation" should use a retrieval-focused branch name, not an owned-session or context-envelope branch name.
- Before writing a phase spec or implementation plan, include a short "scope anchor" that quotes or paraphrases the roadmap phase goal, success criteria, and explicit out-of-scope next-phase items.
- When using Superpowers planning workflows, follow the gates explicitly: do not create a design spec unless the brainstorming workflow calls for one, do not create the implementation plan until the spec/review gate is satisfied, and always end planning by asking whether to use Subagent-Driven or Inline Execution.
- If the user asks directly to "plan" an already-scoped phase, create the implementation plan first. Add a separate design spec only when the phase has unresolved architecture choices or the user asks for one.
- Preserve local-first behavior by default.
- Treat memory provenance and project isolation as correctness requirements, not polish.
- When a review surfaces a residual risk, either fix it in the branch or record it in the follow-up backlog with enough detail to be actionable.

## Review-Learned Engineering Rules

These rules are repo-agnostic lessons from prior review feedback. Apply them when they fit the task; do not cargo-cult them into unrelated code.

- When building an eval, proof harness, fixture loader, importer, or file-backed workflow, test the failure contract as carefully as the success path. Cover missing directories, empty inputs, malformed files, partial valid/invalid input sets, setup failures, cleanup failures, and the zero-executed-cases path.
- Do not let harness setup failures masquerade as poor product metrics. Aggregate quality, retention, latency, or performance metrics from executed cases only, and report setup/load failures as explicit failed cases.
- When writing parsers, compressors, filters, CLI bridges, or regex-driven classifiers, use realistic input fixtures before broadening logic. Include ANSI color, package-manager wrappers, continuation lines, quoted paths, spaces, submodules, malformed records, mixed success/failure summaries, and failures hidden in the middle of long output.
- For any lossy reducer such as compression, summarization, filtering, dedupe, or event coalescing, prove retention of actionable details, not just size reduction. The test should fail if the human/debugging signal disappears.
- Treat side effects by their role in the user path. Primary execution failures should become visible terminal failures; audit, logging, telemetry, and persistence side effects should be isolated and captured without breaking otherwise successful primary responses.
- For async UI, streaming, polling, and retry flows, model identity explicitly. Test stale responses, session switches, concurrent operations, retry/poll transitions, populated-data-plus-error states, and terminal lifecycle events.
- For filesystem and git workflows, assume hostile local reality. Test unreadable paths, ignored files, untracked directories, literal path handling, submodules/gitlinks, command failure, partial success, symlink boundaries, and configured-root versus ambient-cwd behavior.
- Create resources at the boundary that owns their configuration and lifetime. Lazy-create when workdir/config can vary or fail, reuse shared stores when state must be consistent, and close resources when initialization or route handling throws.
- Documentation, PR notes, and product claims must match implemented and verified behavior. State future architecture as future work, classify residual risk, and include a concrete next action for deferred items.
- When stacking PRs, rebase dependent branches after the base branch changes, rerun targeted verification, and inspect thread-aware review state rather than relying only on top-level bot comments.

## Phase Boundary Rules

Use the roadmap phase success criteria, not an empty Beads queue, to decide whether a phase is complete.

- Blocks current phase: correctness bug, missing success criterion, broken user path, or misleading product claim.
- Tracked but does not block phase: edge-case support, better coverage, optional CI breadth, future audit polish, scale/perf improvements, or deferred UX refinement.
- Future phase: work that belongs to later roadmap arcs such as compressor proof, JIT rehydration, cloud sync, multi-agent support, richer multi-turn semantics, or durable metadata needed only by those later arcs.

When implementation uncovers residual risk, keep creating Beads issues for continuity, but classify them with these rules before treating them as phase-blocking work.

## Required End-Of-Task Documentation

After every implementation or planning task, update or create:

1. A PR review guide.
2. A follow-up backlog.

For a task branch, place these under `docs/pr-notes/` using a descriptive filename, for example:

- `docs/pr-notes/phase-2-review-guide.md`
- `docs/pr-notes/phase-2-follow-up-backlog.md`

The PR review guide must include:

- Scope summary.
- Subsystem-by-subsystem change map.
- Reviewer focus areas.
- Known non-blockers and expected warnings.
- Verification commands and results.
- Explicit out-of-scope items.

The follow-up backlog must include:

- Residual risks surfaced during implementation or review.
- Deferred cleanup that should not block the current task.
- Future phase prerequisites discovered during the task.
- Priority labels: `P0`, `P1`, `P2`.
- Concrete next action for each item.

Do not use the backlog to hide a correctness bug that should block the current PR.

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:7510c1e2 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md for details and anti-patterns.

## Session Completion

**When ending a work session**, you MUST complete ALL steps below. Work is NOT complete until `git push` succeeds.

**MANDATORY WORKFLOW:**

1. **File issues for remaining work** - Create issues for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **PUSH TO REMOTE** - This is MANDATORY:
   ```bash
   git pull --rebase
   git push
   git status  # MUST show "up to date with origin"
   ```
5. **Clean up** - Clear stashes, prune remote branches
6. **Verify** - All changes committed AND pushed
7. **Hand off** - Provide context for next session

**CRITICAL RULES:**
- Work is NOT complete until `git push` succeeds
- NEVER stop before pushing - that leaves work stranded locally
- NEVER say "ready to push when you are" - YOU must push
- If push fails, resolve and retry until it succeeds
<!-- END BEADS INTEGRATION -->

<!-- BEGIN BEADS CODEX SETUP: generated by bd setup codex -->
## Beads Codex Setup (Generated)

Use Beads (`bd`) for durable task tracking in repositories that include it. Use the `beads` skill at `.agents/skills/beads/SKILL.md` (project install) or `~/.agents/skills/beads/SKILL.md` (global install) for Beads workflow guidance, then use the `bd` CLI for issue operations.

### Quick Reference

```bash
bd ready                # Find available work
bd show <id>            # View issue details
bd update <id> --claim  # Claim work
bd close <id>           # Complete work
bd prime                # Refresh Beads context
```

### Rules

- Use `bd` for all task tracking; do not create markdown TODO lists.
- Run `bd prime` when Beads context is missing or stale.
- Keep persistent project memory in Beads via `bd remember`; do not create ad hoc memory files.
<!-- END BEADS CODEX SETUP -->

# PR Review Learning Analysis

Generated from GitHub PR metadata for `vivekmaru/Signal-recycler` PRs #1 through #58.

Raw metadata was fetched with `scripts/fetch-pr-review-metadata.mjs` into `.signal-recycler/review-learning/pr-metadata.json`. The committed evidence file is the de-duplicated, non-noise signal set at `docs/research/pr-review-learning/review-signals.json`.

## Evidence Summary

- PRs fetched: 58.
- Merged PRs in the snapshot: 46.
- Open PRs in the snapshot: 8.
- Review threads fetched: 172.
- Non-noise normalized review signals: 205.
- Actionable review signals appeared on at least 32 PRs.

The scrape intentionally filters CodeRabbit rate-limit boilerplate, non-default-base skipped-review notices, and bot greeting comments out of the committed signal set. Those are operational noise, not code-quality evidence.

## Repeated Failure Modes And Learnings

### 1. Harnesses And Evals Can Produce False Greens

Examples:

- PR #2: scenario eval had to stay offline and deterministic; classifier scoring missed false positives and missing rules.
- PR #24: context-index eval needed temp-store errors, write errors, close errors, and cleanup errors converted into suite results instead of escaping or disappearing.
- PR #56: compressor eval needed explicit failures for missing fixture directory, empty fixture directory, malformed fixtures, and aggregate metrics that ignore fixture-load failures.

Learning:

When building a proof harness, the failure contract is as important as the happy path. A harness must fail reviewably when setup/discovery/parsing fails, when it executes zero meaningful cases, or when partial failures would distort aggregate metrics.

Portable rule:

Before claiming an eval or fixture harness proves behavior, test missing inputs, empty inputs, malformed inputs, partial valid/invalid input sets, and setup/cleanup failures.

### 2. Parsers Need Realistic Input Shapes, Not Idealized Strings

Examples:

- PR #12: CLI JSON mode had to keep stdout strictly machine-readable, skip historical events unless watch mode is active, and reject option flags passed as values.
- PR #47: file-change artifacts had to parse `git status --porcelain` paths with NUL-delimited output, treat paths as literals, normalize paths, avoid symlink target reads, and avoid final-workspace diffs masquerading as per-item diffs.
- PR #57: Vitest compression had to account for ANSI color, pnpm wrappers, broad JavaScript error classes, Node `Error [ERR_*]:` forms, assertion diffs, non-test stack frames, pass titles that include `expected ... to`, and the difference between Vitest output and generic noisy output.
- PR #58: TypeScript diagnostics had to retain indented continuation lines, not just headline diagnostics.

Learning:

String parsers fail when tests model the developer's hoped-for output instead of the tool's real output. The missed cases were usually ordinary CLI behavior: color, wrappers, continuation lines, quoting, spaces, submodules, encoded paths, and mixed success/failure summaries.

Portable rule:

For every parser, compressor, or CLI bridge, add fixtures from realistic command output before broadening regexes or filters. Include color/formatting, wrappers, continuation lines, empty and malformed forms, path edge cases, and middle-of-output failures.

### 3. Background Work Must Not Break The Primary User Path

Examples:

- PR #3: memory-audit writes and mock Codex audit writes needed guards so successful proxy/runs were not failed by audit persistence.
- PR #13: SDK `error` events needed to fail runs instead of being treated as benign stream data.
- PR #43: compare execution needed terminal failure events when a leg throws, and compare child sessions should only exist when each leg actually starts.

Learning:

Auxiliary capture, audit, and observability code should degrade explicitly without corrupting the primary response path. Conversely, execution failures must surface as terminal failure states instead of being swallowed.

Portable rule:

Classify side effects before coding: primary-path failures should become user-visible failures; audit/logging/persistence failures should be isolated, captured, and tested so they do not convert a successful primary operation into a broken user path.

### 4. UI State Needs Identity, Not Just Timing Or Counts

Examples:

- PR #11: dashboard summaries needed complete session events, durable session linkage, lifecycle state, and bounded polling rather than title regexes or partial event lists.
- PR #15: preview errors needed to be scoped to the active prompt and cleared when prompt changes.
- PR #22: context preview state needed guards against stale filtered responses and in-flight invalidation when reindex starts.
- PR #31: session detail had repeated issues around preserving selected session identity, avoiding replacement of populated timelines with poll errors, and tracking successful loads independently of event count.
- PR #40: SSE behavior needed stable replay ordering, dedupe bounds, event IDs, reconnection behavior, and avoidance of full-history replay through per-event state updates.

Learning:

Async UI bugs clustered around using timing, counts, or incidental strings as state identity. The fixes generally introduced explicit request/session/event identity and separated stale errors from current data.

Portable rule:

For async UI and streaming flows, model identity explicitly. Tests should cover stale responses, session switches, concurrent operations, retry/poll transitions, and populated-data-plus-error states.

### 5. Local-First And Git Workflows Need Hostile Path Tests

Examples:

- PR #17: scanners had to skip unreadable files, preserve chunk boundaries and line endings, guard directory traversal errors, and delete stale path rows when an incremental scan yields no chunks.
- PR #21: reindexing needed to distinguish empty repos from scan failures, avoid wiping index on failure, and fail when scans partially skipped unreadable files.
- PR #52 and PR #54: compare/replay isolation had to detect ignored files, submodule dirtiness, gitlink diffs, directory entries in untracked overlays, and `.gitmodules` path pitfalls.

Learning:

Local-first code touches real filesystems and git states. Review repeatedly found cases where clean demo repos worked but unreadable files, ignored paths, submodules, directory entries, gitlinks, and failed status calls changed correctness.

Portable rule:

When code walks a filesystem or shells out to git, test unreadable paths, ignored files, untracked directories, submodules/gitlinks, literal path handling, command failure, and partial-success behavior before calling the workflow robust.

### 6. Resource Lifetimes And Stores Should Be Created At The Right Boundary

Examples:

- PR #21: context-index store creation needed to be deferred until route invocation, retried after transient open failures, and closed when initialization throws.
- PR #26: sessions needed a shared in-memory context index and reuse of existing DB handles.
- PR #41: eval report directories needed to resolve from configured workdir rather than ambient process cwd.

Learning:

Several misses came from creating stores too early, in the wrong scope, or against the wrong base path.

Portable rule:

For resources tied to workdirs, routes, or sessions, verify the lifetime boundary explicitly. Lazy-create where configuration can change or fail, reuse where shared state is required, and test path resolution against configured roots rather than ambient cwd.

### 7. Product Claims And Docs Must Match Implemented Behavior

Examples:

- PR #9 and PR #13 review-guide comments flagged documentation/review-note claims that were stronger than the implementation evidence.
- PR #24 needed review-guide correction for store description.
- Phase-boundary work later clarified that residual risks should be classified rather than silently treated as phase blockers or hidden in backlogs.

Learning:

Reviewers often caught places where docs sounded more certain than the code. This is a product correctness issue because Signal Recycler's priorities include transparent auditability.

Portable rule:

Documentation and PR notes must say what was implemented and verified, not what the architecture intends to support later. If a risk is deferred, classify it and give a concrete next action.

### 8. Stacked PRs And Review Loops Need Their Own Hygiene

Examples:

- PR #56/#57/#58 showed that fixing the base branch makes stacked branches dirty until they are rebased and reverified.
- CodeRabbit rate-limit and non-default-base notices appeared repeatedly but did not map to actionable code changes.
- Thread-aware GraphQL review checks were required because top-level comments alone missed inline review state.

Learning:

Review workflow correctness is separate from code correctness. A clean local branch can still be dirty against a changed stacked base, and bot comments can be non-actionable noise.

Portable rule:

For stacked PRs, rebase dependents after the base changes, rerun targeted verification, and inspect review threads rather than relying on top-level bot comments.

## Repo-Specific Signals Worth Keeping

- Treat `docs/validation-roadmap.md` success criteria as the phase boundary, not the size of the Beads queue.
- Keep Beads as the durable task source, but do not close required work merely because it is blocked or deferred.
- In this repo, GitHub PR work uses the `upstream` remote.
- CodeRabbit rate-limit comments and non-default-base skipped-review notices are not actionable by themselves; unresolved review threads and failing checks are actionable.
- Context indexing, memory provenance, and project isolation are correctness requirements for Signal Recycler, not polish.

## Current Open-Snapshot Note

The scrape was a live snapshot. It reported unresolved threads on open PRs at fetch time; those belong to the PR review loop for their branches, not this learning-analysis branch. The normalized evidence still includes them because they are useful signal.

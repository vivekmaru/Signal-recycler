# PR Review Learning Analysis Follow-Up Backlog

## P0

- None.

## P1

- Address active unresolved review threads on still-open PRs.
  - Next action: run the normal PR review loop for open PRs surfaced by the latest scrape, starting with unresolved threads on PR #57 if they are still present.
  - Tracking: `idea-1-dpx`.

## P2

- Turn repeated review-learned rules into lightweight checklists.
  - Next action: add optional PR-template or review-guide checklist snippets for parser fixtures, harness failure contracts, async identity, filesystem/git hostile-path tests, and stacked PR hygiene.
- Add a recurring review-learning refresh cadence.
  - Next action: after another batch of PRs, rerun `node scripts/fetch-pr-review-metadata.mjs`, compare the new signal clusters with `docs/research/pr-review-learning-analysis.md`, and update `AGENTS.md` only for repeated patterns.
- Reduce committed evidence size if it becomes noisy.
  - Next action: if future scrapes grow too large, add a compact markdown or JSONL summary format while keeping the full raw scrape local under `.signal-recycler/`.

## Residual Risk

- This analysis depends on GitHub review-thread metadata available at scrape time. Deleted comments, edited comments, or review systems outside GitHub may not be represented.
- The normalized signal classifier is intentionally simple; reviewers should treat the analysis as evidence-backed synthesis, not a perfect taxonomy.

# PR Review Learning Analysis Review Guide

## Scope Summary

This branch turns historical PR review feedback into reusable agent guidance. It fetches PR metadata, normalizes non-noise review signals, documents repeated failure modes, and updates `AGENTS.md` with mostly repo-agnostic engineering rules.

## Subsystem Change Map

- `scripts/fetch-pr-review-metadata.mjs`
  - Adds a reproducible GitHub metadata scraper for PRs in `vivekmaru/Signal-recycler`.
  - Fetches PR metadata, files, issue comments, review bodies, review comments, review threads, and commits.
  - Paginates the PR list and all fetched GraphQL connections instead of relying on fixed `first:100` caps.
  - Retries transient GitHub network failures before failing the scrape.
  - Writes full raw metadata to `.signal-recycler/review-learning/pr-metadata.json`.
  - Writes de-duplicated, non-noise review signals to `docs/research/pr-review-learning/review-signals.json`.
- `docs/research/pr-review-learning/review-signals.json`
  - Commits the normalized evidence set used for analysis.
  - Filters CodeRabbit rate-limit/skipped-review boilerplate and bot greeting comments.
- `docs/research/pr-review-learning-analysis.md`
  - Clusters review feedback into portable engineering lessons and repo-specific operational notes.
- `AGENTS.md`
  - Adds review-learned engineering rules framed as general coding guidance, with existing repo-specific phase/task rules left intact.

## Reviewer Focus Areas

- Confirm the new `AGENTS.md` rules are broad engineering discipline rather than overfitted Signal Recycler anecdotes.
- Confirm repo-specific observations remain in the analysis doc or existing project rules instead of dominating `AGENTS.md`.
- Confirm the scraper excludes bot boilerplate while keeping actionable review-thread content.
- Confirm the analysis claims are grounded in the committed `review-signals.json` evidence.

## Known Non-Blockers And Expected Warnings

- The full raw scrape is local-only under `.signal-recycler/` and is not committed.
- Some historical review signals are duplicated in GitHub's API surface; the committed evidence file de-duplicates by PR, priority, path, line, title, and body.
- The scrape is a point-in-time snapshot. Open PR review state can change after generation.

## Verification Commands And Results

- `node scripts/fetch-pr-review-metadata.mjs`
  - Passed. Fetched 59 PRs, 181 review threads, and wrote 317 de-duplicated non-noise signals.
- `node --check scripts/fetch-pr-review-metadata.mjs`
  - Passed.
- `node -e 'JSON.parse(require("fs").readFileSync("docs/research/pr-review-learning/review-signals.json", "utf8")); console.log("review-signals json ok")'`
  - Passed.
- `git diff --check`
  - Passed.

## Explicit Out-Of-Scope Items

- Addressing newly discovered open PR review comments.
- Changing Beads issue states for historical PR work.
- Building automated lint rules from the learnings.
- Retrofitting old PR notes.

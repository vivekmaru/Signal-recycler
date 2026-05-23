# Phase Boundary Triage Review Guide

## Scope Summary

This slice records the phase-boundary rule for Signal Recycler work and applies it to the live Beads queue after the compare snapshot hardening PRs merged.

The intent is to keep follow-up capture healthy without letting every new `idea-*` issue recursively extend the current phase.

## Subsystem Change Map

- `AGENTS.md`
  - Adds phase-boundary rules that distinguish current-phase blockers, tracked non-blockers, and future-phase work.
- Beads
  - Classifies open issues with `tracked-non-blocker` or `future-phase` labels.
  - Keeps the two compare snapshot decision issues open as P2 future/non-blocking work after recording their decisions.
- `docs/pr-notes/`
  - Adds this review guide and follow-up backlog for the planning/triage slice.

## Reviewer Focus Areas

- Confirm the boundary rule matches the roadmap discipline in `docs/validation-roadmap.md`.
- Confirm no open issue is being hidden if it represents a correctness bug, missing success criterion, broken user path, or misleading product claim.
- Confirm compare snapshot edge cases are treated as explicit decisions, not silent implementation gaps.

## Known Non-Blockers And Expected Warnings

- No production code changes are part of this slice.
- No test suite is required for the guidance-only file changes.
- Beads may warn that `.beads` export files are ignored; the Dolt-backed issue state remains the source of truth.

## Verification Commands And Results

- `git pull --ff-only upstream main`
  - Passed; `main` was already up to date before branching.
- `bd list --status=open --json`
  - Passed; queue classification was based on the live open issue list.
- `bd stats`
  - Passed before triage; showed 54 total issues, 12 open, 0 in progress, 0 blocked.
  - Passed after triage; showed 54 total issues, 12 open, 0 in progress, 0 blocked.
- `bd list --status=open --json`
  - Passed after triage; all remaining open issues are P2 and carry `tracked-non-blocker` or `future-phase` labels.
- `git diff --check`
  - Passed after documentation edits.

## Explicit Out-Of-Scope Items

- Implementing ignored-file manifests for compare snapshots.
- Implementing recursive dirty-submodule snapshot overlays.
- Reprioritizing the broader roadmap beyond classifying the live open queue.
- Changing production compare/replay behavior.

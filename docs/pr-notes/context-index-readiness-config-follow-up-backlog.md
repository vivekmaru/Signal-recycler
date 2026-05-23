# Context Index Readiness Config Follow-Up Backlog

## Scope Anchor

This branch exposes Context Index FTS5 readiness through `/api/config` before the dashboard treats source indexing as always available. It deliberately avoids UI ownership conflicts and does not change `ContextIndexView.tsx`.

## Completed In This Slice

Beads:

- `idea-1-6pe`: expose Context Index FTS5 readiness through API config with available/unavailable server tests.

## P1: Gate Context Index UI Actions On Readiness

Residual risk: `/api/config` now exposes readiness, but the dashboard still needs a follow-up to consume it before users hit context-index route failures.

Concrete next action: update the appropriate UI owner branch to read `config.contextIndex` and disable or explain source indexing actions when readiness is unavailable.

## P2: Add Health Endpoint Readiness Detail If Operators Need It

Residual risk: readiness is visible through `/api/config`, but `/health` remains a minimal liveness response.

Concrete next action: if operator workflows need health checks for FTS availability, extend `/health` with non-breaking readiness detail or add a dedicated readiness endpoint.

## P2: Expand Diagnostics Beyond Error Message

Residual risk: unavailable readiness reports the initialization error message but not structured categories such as missing FTS5, locked DB, or filesystem permission problems.

Concrete next action: classify known Context Index initialization failures into stable diagnostic codes after more real-world failures are observed.

# Dashboard API Errors Follow-Up Backlog

## P0

- None.

## P1

- None.

## P2

- Add optional debug-detail disclosure for dashboard API errors (`idea-1-2r3`).
  - Residual risk: `ApiError.debugDetail` preserves raw server output, but the current UI intentionally keeps error boxes concise and does not expose details inline.
  - Next action: design a restrained disclosure pattern if repeated debugging requires viewing raw details without opening DevTools.

## Residual Risk

- API helpers now parse common JSON error shapes. If future backend routes return a different nested error contract, the dashboard will still fall back to status-based messages until that shape is added.

## Deferred Cleanup

- None.

## Future Phase Prerequisites

- None discovered.

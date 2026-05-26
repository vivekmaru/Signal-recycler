# Dashboard API Errors Follow-Up Backlog

## P0

- None.

## P1

- None.

## P2

- Consider a shared error-box component if multiple non-dashboard views need the same opt-in debug disclosure.
  - Residual risk: this slice intentionally wires the dashboard/top-level API banner only, so context index, evals, memory, and session-detail inline boxes continue to render concise text without inline debug detail.
  - Next action: wait for repeated debugging need in those views, then extract the disclosure behavior into a small shared component.

## Residual Risk

- API helpers now parse common JSON error shapes. If future backend routes return a different nested error contract, the dashboard will still fall back to status-based messages until that shape is added.
- Dashboard debug details can contain raw server output. They are opt-in in the UI, but reviewers should keep checking that normal visible error text stays concise.
- PR #60 review follow-up covered non-`Error` partial refresh failures so object rejections use source-specific fallback text instead of `[object Object]`.

## Deferred Cleanup

- None.

## Future Phase Prerequisites

- None discovered.

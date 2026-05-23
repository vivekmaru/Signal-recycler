# Context Index Preview Error Guard Follow-up Backlog

## P1 - Add rendered Context Index preview interaction coverage

Residual risk: the current web package does not include a DOM component testing setup, so this slice tests the stale response guard at the view module boundary instead of rendering `ContextIndexView` and simulating prompt edits around an in-flight request.

Concrete next action: choose a project-wide web component test approach, then add a rendered regression that starts a preview, edits the prompt before the request rejects, and asserts that "Retrieval failed" is not displayed.

## P2 - Consolidate async stale-response guard patterns

Residual risk: `ContextIndexView` has similar request-id guards for status, preview, and chunk detail. The preview guard is now explicit, but related patterns remain inline.

Concrete next action: after Context Index readiness work settles, review whether a tiny shared local helper inside this view can reduce repeated stale-response checks without hiding the request-specific behavior.

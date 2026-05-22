# Retrieval Preview Filter Test Follow-Up Backlog

## P2: Add Browser-Level Filter Preview Coverage

Beads: `idea-1-8ew`

Residual risk: this PR proves the view request builder and API route behavior, but it does not click through the rendered dashboard in a browser.

Concrete next action: when the project has a browser test harness for dashboard interactions, add a Context Index preview test that toggles source-type chips and asserts the resulting rows are constrained by source type.

## P2: Consolidate Context Index Fixture Expectations

Residual risk: server tests currently rely on fixture content and lexical retrieval behavior directly, which is useful but can become noisy if the fixture corpus changes.

Concrete next action: add a small helper for Context Index fixture reindex and retrieval assertions if more API route tests need to share the same setup.

## P2: Revisit API Client Error Surface Separately

Residual risk: this branch intentionally avoids `apps/web/src/api.ts` because another worker is editing that area, so API client error-message improvements remain separate work.

Concrete next action: complete the dashboard API errors branch and keep any API client error parsing tests there.

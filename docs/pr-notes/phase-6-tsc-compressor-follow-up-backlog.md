# Phase 6 TypeScript Diagnostics Compressor Follow-Up Backlog

## P0

- None.

## P1

- None.

## P2

- Keep watching for TypeScript output modes beyond the observed non-TTY diagnostic-only format.
  - Next action: add fixture-backed retained-needle cases if `tsc --pretty`, project references, build mode, or localized compiler text produce a different diagnostic shape.
- Add support for additional TypeScript diagnostic formats only when observed.
  - Next action: collect concrete examples for pretty terminal output, project-reference summaries, or localized compiler text before changing the parser.
- Consider reporting compressed diagnostic counts by TS code in eval details.
  - Next action: add code-count metrics if reviewers need more audit granularity than retained diagnostic lines plus summary counts.

## Residual Risk

- `idea-1-kzy` resolved the PR #56 follow-up by validating real non-TTY `tsc` output through the proof harness. The observed output was diagnostic-only and canonical, so the compressor now avoids unsafe generic fallback instead of adding speculative parser breadth.
- The parser is intentionally narrow. It should preserve the current deterministic Phase 6 signal, but future compiler output modes may need new fixture-backed cases.

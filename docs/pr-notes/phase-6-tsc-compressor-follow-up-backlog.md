# Phase 6 TypeScript Diagnostics Compressor Follow-Up Backlog

## P0

- None.

## P1

- Validate the compressor against real proof-harness `tsc` output after PR #56 lands.
  - Next action: run the proof harness with a real TypeScript failure and add a fixture-backed regression if its format differs from canonical `path(line,column): error TSxxxx: message` output.

## P2

- Add support for additional TypeScript diagnostic formats only when observed.
  - Next action: collect concrete examples for pretty terminal output, project-reference summaries, or localized compiler text before changing the parser.
- Consider reporting compressed diagnostic counts by TS code in eval details.
  - Next action: add code-count metrics if reviewers need more audit granularity than retained diagnostic lines plus summary counts.

## Residual Risk

- The parser is intentionally narrow. It should preserve the current deterministic Phase 6 signal, but future compiler output modes may need new fixture-backed cases.

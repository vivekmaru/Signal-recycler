# Phase 6 Compressor Proof Harness Follow-Up Backlog

## P1: Land Command-Family Compressors Against This Contract

Residual risk: the proof harness now measures reduction, retention, and latency, but the current generic compressor is still not command-aware.

Beads:

- `idea-1-bc6`: Vitest / pnpm test compressor.
- `idea-1-t6w`: TypeScript diagnostics compressor.

Concrete next action: rebase the command-family branches onto this harness and make their fixtures pass the same proof contract.

## P2: Add Raw Output Recovery References

Residual risk: Phase 6 proves safe reduction, but compressed output still only contains a marker rather than a durable raw-output reference.

Concrete next action: design raw-output reference storage after the command-family compressors prove useful and before Phase 7 rehydration depends on it.

# Phase Boundary Triage Follow-Up Backlog

## P1: None

No remaining open Beads issue currently blocks the active phase under the phase-boundary rule.

## P2: Re-check Labels Before Starting The Next Roadmap Arc

Residual risk: future follow-ups can still accumulate and look urgent if they are not periodically classified.

Concrete next action: before starting the next major roadmap arc, run `bd ready` and confirm each ready item is still correctly labeled as `tracked-non-blocker`, `future-phase`, or `phase-blocker`.

## P2: Convert Phase Labels Into A Report If The Queue Grows Again

Residual risk: Beads labels are enough for the current queue, but a larger queue may need a short generated status report to make phase progress easier to scan.

Concrete next action: if open issues exceed roughly twenty again, generate a concise phase-boundary report from `bd list --status=open --json`.

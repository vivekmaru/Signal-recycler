# Compare and Replay Execution Follow-Up Backlog

## P1: Add Durable File-Change Artifacts For Diff Rendering

Residual risk: compare now executes with-memory and without-memory runs, but the Diff tab still cannot show actual file changes because owned sessions do not persist durable file-change artifacts.

Beads: `idea-1-tu6`

Next action: define and implement a file-change artifact contract for owned-session adapters, then render changed files and hunks in the Session Detail Diff tab.

## P1: Add Browser-Level Regression For Compare And Replay Controls

Residual risk: API tests prove the execution contract, but there is not yet an automated browser regression that clicks Session Detail Compare/Replay and verifies the rendered state transition.

Beads: `idea-1-5yg`

Next action: add a UI smoke or browser test that creates a mock session, runs Compare, verifies the Diff tab result, then runs Replay and verifies navigation to the replay session.

## P2: Preserve Original Adapter Configuration More Explicitly

Residual risk: new sessions now record resolved adapter metadata on user prompt events when the adapter registry can resolve it, and older sessions infer adapter from execution envelope events. Sessions with neither artifact still fall back to `default`, which is conservative but less explicit than first-class run metadata.

Beads: `idea-1-3c8`

Next action: add first-class session run metadata storage when richer resume/replay semantics need more than event metadata.

## P2: Compare Multi-Turn Session Histories

Residual risk: compare and replay currently use the latest recorded prompt artifact, not a full multi-turn transcript. That matches the available artifacts but is not a full historical replay model.

Beads: `idea-1-m2p`

Next action: after owned-session transcript artifacts are durable, design compare/replay execution over a selected turn range or full session history.

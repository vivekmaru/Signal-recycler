import { execFileSync } from "node:child_process";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  capturePreRunFileStatuses,
  parsePorcelainStatus,
  parseUnifiedDiffHunks,
  recordFileChangeArtifactsFromItems
} from "./fileChangeArtifacts.js";

function git(workdir: string, args: string[]): void {
  execFileSync("git", ["-C", workdir, ...args], { stdio: "ignore" });
}

function initRepo(): string {
  const workdir = mkdtempSync(join(tmpdir(), "signal-recycler-file-artifacts-"));
  git(workdir, ["init"]);
  git(workdir, ["config", "user.email", "test@example.com"]);
  git(workdir, ["config", "user.name", "Signal Recycler Test"]);
  writeFileSync(join(workdir, "note.txt"), "before\nshared\n", "utf8");
  git(workdir, ["add", "note.txt"]);
  git(workdir, ["commit", "-m", "initial"]);
  return workdir;
}

describe("file change artifacts", () => {
  it("parses unified diff hunks into line records", () => {
    const hunks = parseUnifiedDiffHunks(`diff --git a/a.txt b/a.txt
@@ -1,2 +1,2 @@
-old
+new
 same
`);

    expect(hunks).toEqual([
      {
        oldStart: 1,
        oldLines: 2,
        newStart: 1,
        newLines: 2,
        heading: null,
        lines: [
          { kind: "delete", content: "old", oldLine: 1, newLine: null },
          { kind: "add", content: "new", oldLine: null, newLine: 1 },
          { kind: "context", content: "same", oldLine: 2, newLine: 2 }
        ]
      }
    ]);
  });

  it("parses NUL-delimited porcelain paths without shell-style quoting", () => {
    const statuses = parsePorcelainStatus('?? a b.txt\0 M quoted "name".txt\0R  new name.txt\0old name.txt\0');

    expect(statuses.get("a b.txt")).toBe("??");
    expect(statuses.get('quoted "name".txt')).toBe(" M");
    expect(statuses.get("new name.txt")).toBe("R ");
    expect(statuses.has("old name.txt")).toBe(false);
  });

  it("detects pre-run status for paths with spaces", async () => {
    const workdir = initRepo();
    writeFileSync(join(workdir, "two words.txt"), "before\n", "utf8");

    const { statuses, unavailableReason } = await capturePreRunFileStatuses(workdir);

    expect(unavailableReason).toBeNull();
    expect(statuses.get("two words.txt")).toBe("??");
  });

  it("records a durable artifact event with git-derived hunks", async () => {
    const workdir = initRepo();
    const preRunStatuses = await capturePreRunFileStatuses(workdir);
    writeFileSync(join(workdir, "note.txt"), "after\nshared\n", "utf8");
    const createEvent = vi.fn((event) => event);
    const store = { createEvent } as never;

    const artifacts = await recordFileChangeArtifactsFromItems({
      store,
      sessionId: "session_1",
      adapter: "mock",
      workingDirectory: workdir,
      items: [
        {
          id: "patch_1",
          type: "file_change",
          status: "completed",
          changes: [{ path: "note.txt", kind: "update" }]
        }
      ],
      preRunStatuses
    });

    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({
      kind: "file_change",
      schemaVersion: 1,
      sessionId: "session_1",
      adapter: "mock",
      sourceItemId: "patch_1",
      summary: { filesChanged: 1, filesWithHunks: 1 },
      files: [
        {
          path: "note.txt",
          changeKind: "update",
          applyStatus: "completed",
          captureStatus: "captured",
          preRunStatus: null
        }
      ]
    });
    expect(artifacts[0]?.files[0]?.hunks[0]?.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "delete", content: "before" }),
        expect.objectContaining({ kind: "add", content: "after" })
      ])
    );
    expect(createEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: "session_1",
        category: "file_change_artifact",
        title: "File changes captured",
        metadata: { artifact: artifacts[0] }
      })
    );
  });

  it("diffs adapter-reported paths literally instead of as pathspec patterns", async () => {
    const workdir = initRepo();
    writeFileSync(join(workdir, "*.txt"), "glob before\n", "utf8");
    writeFileSync(join(workdir, "other.txt"), "other before\n", "utf8");
    git(workdir, ["--literal-pathspecs", "add", "--", "*.txt", "other.txt"]);
    git(workdir, ["commit", "-m", "add literal glob files"]);
    const preRunStatuses = await capturePreRunFileStatuses(workdir);
    writeFileSync(join(workdir, "*.txt"), "glob after\n", "utf8");
    writeFileSync(join(workdir, "other.txt"), "other after\n", "utf8");

    const artifacts = await recordFileChangeArtifactsFromItems({
      store: { createEvent: vi.fn((event) => event) } as never,
      sessionId: "session_1",
      adapter: "mock",
      workingDirectory: workdir,
      items: [
        {
          id: "patch_1",
          type: "file_change",
          status: "completed",
          changes: [{ path: "*.txt", kind: "update" }]
        }
      ],
      preRunStatuses
    });

    const changedLines = artifacts[0]?.files[0]?.hunks.flatMap((hunk) => hunk.lines.map((line) => line.content));
    expect(changedLines).toEqual(expect.arrayContaining(["glob before", "glob after"]));
    expect(changedLines).not.toContain("other after");
  });

  it("normalizes equivalent relative paths before pre-run status lookup", async () => {
    const workdir = initRepo();
    writeFileSync(join(workdir, "note.txt"), "user edit\nshared\n", "utf8");
    const preRunStatuses = await capturePreRunFileStatuses(workdir);
    writeFileSync(join(workdir, "note.txt"), "agent edit\nshared\n", "utf8");

    const artifacts = await recordFileChangeArtifactsFromItems({
      store: { createEvent: vi.fn((event) => event) } as never,
      sessionId: "session_1",
      adapter: "mock",
      workingDirectory: workdir,
      items: [
        {
          id: "patch_1",
          type: "file_change",
          status: "completed",
          changes: [{ path: "./dir/../note.txt", kind: "update" }]
        }
      ],
      preRunStatuses
    });

    expect(artifacts[0]?.files[0]).toMatchObject({
      path: "note.txt",
      captureStatus: "unavailable",
      preRunStatus: " M",
      hunks: []
    });
  });

  it("records one run-level artifact for repeated file-change items on the same path", async () => {
    const workdir = initRepo();
    const preRunStatuses = await capturePreRunFileStatuses(workdir);
    writeFileSync(join(workdir, "note.txt"), "final\nshared\n", "utf8");

    const artifacts = await recordFileChangeArtifactsFromItems({
      store: { createEvent: vi.fn((event) => event) } as never,
      sessionId: "session_1",
      adapter: "mock",
      workingDirectory: workdir,
      items: [
        {
          id: "patch_1",
          type: "file_change",
          status: "completed",
          changes: [{ path: "note.txt", kind: "update" }]
        },
        {
          id: "patch_2",
          type: "file_change",
          status: "completed",
          changes: [{ path: "./note.txt", kind: "update" }]
        }
      ],
      preRunStatuses
    });

    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]).toMatchObject({
      sourceItemId: null,
      summary: { filesChanged: 1 },
      files: [expect.objectContaining({ path: "note.txt", captureStatus: "captured" })]
    });
  });

  it("keeps path-only artifacts when hunk capture is unavailable", async () => {
    const createEvent = vi.fn((event) => event);

    const artifacts = await recordFileChangeArtifactsFromItems({
      store: { createEvent } as never,
      sessionId: "session_1",
      adapter: "mock",
      workingDirectory: "/tmp/not-a-git-repo",
      items: [
        {
          type: "file_change",
          status: "completed",
          changes: [{ path: "note.txt", kind: "update" }]
        }
      ]
    });

    expect(artifacts[0]?.files[0]).toMatchObject({
      path: "note.txt",
      captureStatus: "unavailable",
      hunks: []
    });
    expect(createEvent).toHaveBeenCalledOnce();
  });

  it("does not synthesize added-file hunks when pre-run status is unavailable", async () => {
    const workdir = mkdtempSync(join(tmpdir(), "signal-recycler-not-git-"));
    writeFileSync(join(workdir, "new file.txt"), "new content\n", "utf8");
    const preRunStatuses = await capturePreRunFileStatuses(workdir);

    const artifacts = await recordFileChangeArtifactsFromItems({
      store: { createEvent: vi.fn((event) => event) } as never,
      sessionId: "session_1",
      adapter: "mock",
      workingDirectory: workdir,
      items: [
        {
          id: "patch_1",
          type: "file_change",
          status: "completed",
          changes: [{ path: "new file.txt", kind: "add" }]
        }
      ],
      preRunStatuses
    });

    expect(preRunStatuses.unavailableReason).toBeTruthy();
    expect(artifacts[0]?.files[0]).toMatchObject({
      path: "new file.txt",
      changeKind: "add",
      captureStatus: "unavailable",
      statusMessage: "Pre-run file status was unavailable, so isolated hunk capture was skipped.",
      preRunStatus: null,
      hunks: []
    });
  });

  it("does not read symlink targets for synthetic added-file hunks", async () => {
    const outsideDir = mkdtempSync(join(tmpdir(), "signal-recycler-outside-"));
    const outsidePath = join(outsideDir, "secret.txt");
    writeFileSync(outsidePath, "outside secret\n", "utf8");
    const workdir = initRepo();
    const preRunStatuses = await capturePreRunFileStatuses(workdir);
    symlinkSync(outsidePath, join(workdir, "linked-secret.txt"));

    const artifacts = await recordFileChangeArtifactsFromItems({
      store: { createEvent: vi.fn((event) => event) } as never,
      sessionId: "session_1",
      adapter: "mock",
      workingDirectory: workdir,
      items: [
        {
          id: "patch_1",
          type: "file_change",
          status: "completed",
          changes: [{ path: "linked-secret.txt", kind: "add" }]
        }
      ],
      preRunStatuses
    });

    expect(artifacts[0]?.files[0]).toMatchObject({
      path: "linked-secret.txt",
      captureStatus: "unavailable",
      hunks: []
    });
    expect(JSON.stringify(artifacts)).not.toContain("outside secret");
  });

  it("does not present hunks as captured when a path was dirty before the run", async () => {
    const workdir = initRepo();
    writeFileSync(join(workdir, "note.txt"), "user edit\nshared\n", "utf8");
    const preRunStatuses = await capturePreRunFileStatuses(workdir);
    writeFileSync(join(workdir, "note.txt"), "agent edit\nshared\n", "utf8");

    const artifacts = await recordFileChangeArtifactsFromItems({
      store: { createEvent: vi.fn((event) => event) } as never,
      sessionId: "session_1",
      adapter: "mock",
      workingDirectory: workdir,
      items: [
        {
          id: "patch_1",
          type: "file_change",
          status: "completed",
          changes: [{ path: "note.txt", kind: "update" }]
        }
      ],
      preRunStatuses
    });

    expect(artifacts[0]?.files[0]).toMatchObject({
      path: "note.txt",
      captureStatus: "unavailable",
      statusMessage: "Pre-existing changes prevented isolated hunk capture for this path.",
      preRunStatus: " M",
      hunks: []
    });
  });
});

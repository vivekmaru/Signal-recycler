import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
  fileChangeArtifactSchema,
  type AgentAdapter,
  type FileChangeArtifact,
  type FileChangeArtifactFile,
  type FileChangeHunk
} from "@signal-recycler/shared";
import { type SignalRecyclerStore } from "../store.js";

const execFileAsync = promisify(execFile);
const MAX_DIFF_BYTES = 120_000;
const MAX_STATUS_BYTES = 4_000_000;
const MAX_SYNTHETIC_FILE_BYTES = 80_000;

export type PreRunFileStatuses = {
  statuses: Map<string, string>;
  unavailableReason: string | null;
};

type FileChangeItem = {
  id?: string;
  type: "file_change";
  changes?: Array<{
    path?: unknown;
    kind?: unknown;
  }>;
  status?: unknown;
};

type CaptureInput = {
  store: SignalRecyclerStore;
  sessionId: string;
  adapter: AgentAdapter;
  workingDirectory: string | undefined;
  items: unknown[];
  preRunStatuses?: PreRunFileStatuses;
};

export async function capturePreRunFileStatuses(
  workingDirectory: string | undefined
): Promise<PreRunFileStatuses> {
  if (!workingDirectory) {
    return { statuses: new Map(), unavailableReason: "Working directory was not provided." };
  }
  try {
    const { stdout } = await execFileAsync("git", [
      "-C",
      workingDirectory,
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all"
    ], { maxBuffer: MAX_STATUS_BYTES });
    return { statuses: parsePorcelainStatus(stdout), unavailableReason: null };
  } catch (error) {
    return { statuses: new Map(), unavailableReason: (error as Error).message };
  }
}

export async function recordFileChangeArtifactsFromItems(input: CaptureInput): Promise<FileChangeArtifact[]> {
  if (!input.workingDirectory) return [];
  const workingDirectory = input.workingDirectory;
  const fileChangeItems = input.items.filter(isFileChangeItem);
  if (fileChangeItems.length === 0) return [];

  const artifacts: FileChangeArtifact[] = [];
  for (const item of fileChangeItems) {
    const files = await Promise.all(
      normalizedChanges(item).map((change) =>
        fileArtifact({
          workdir: workingDirectory,
          path: change.path,
          changeKind: change.kind,
          applyStatus: normalizedApplyStatus(item.status),
          preRunStatus: input.preRunStatuses?.statuses.get(change.path) ?? null,
          preRunStatusUnavailableReason: input.preRunStatuses?.unavailableReason ?? null
        })
      )
    );
    if (files.length === 0) continue;

    const artifact = fileChangeArtifactSchema.parse({
      kind: "file_change",
      schemaVersion: 1,
      sessionId: input.sessionId,
      adapter: input.adapter,
      workdir: workingDirectory,
      capturedAt: new Date().toISOString(),
      sourceItemId: typeof item.id === "string" ? item.id : null,
      files,
      summary: {
        filesChanged: files.length,
        filesWithHunks: files.filter((file) => file.hunks.length > 0).length
      }
    });

    input.store.createEvent({
      sessionId: input.sessionId,
      category: "file_change_artifact",
      title: "File changes captured",
      body: summarizeArtifact(artifact),
      metadata: { artifact }
    });
    artifacts.push(artifact);
  }

  return artifacts;
}

function isFileChangeItem(item: unknown): item is FileChangeItem {
  return Boolean(item && typeof item === "object" && (item as { type?: unknown }).type === "file_change");
}

function normalizedChanges(item: FileChangeItem): Array<{ path: string; kind: FileChangeArtifactFile["changeKind"] }> {
  const changes = Array.isArray(item.changes) ? item.changes : [];
  const seen = new Set<string>();
  const normalized: Array<{ path: string; kind: FileChangeArtifactFile["changeKind"] }> = [];
  for (const change of changes) {
    if (typeof change.path !== "string" || !isSafeRelativePath(change.path)) continue;
    if (seen.has(change.path)) continue;
    seen.add(change.path);
    normalized.push({
      path: change.path,
      kind:
        change.kind === "add" || change.kind === "delete" || change.kind === "update"
          ? change.kind
          : "unknown"
    });
  }
  return normalized;
}

async function fileArtifact(input: {
  workdir: string;
  path: string;
  changeKind: FileChangeArtifactFile["changeKind"];
  applyStatus: FileChangeArtifactFile["applyStatus"];
  preRunStatus: string | null;
  preRunStatusUnavailableReason: string | null;
}): Promise<FileChangeArtifactFile> {
  if (input.preRunStatusUnavailableReason !== null) {
    return {
      path: input.path,
      changeKind: input.changeKind,
      applyStatus: input.applyStatus,
      captureStatus: "unavailable",
      statusMessage: "Pre-run file status was unavailable, so isolated hunk capture was skipped.",
      preRunStatus: null,
      hunks: []
    };
  }

  if (input.preRunStatus !== null) {
    return {
      path: input.path,
      changeKind: input.changeKind,
      applyStatus: input.applyStatus,
      captureStatus: "unavailable",
      statusMessage: "Pre-existing changes prevented isolated hunk capture for this path.",
      preRunStatus: input.preRunStatus,
      hunks: []
    };
  }

  if (input.changeKind === "add" && input.preRunStatus === null) {
    const synthetic = await syntheticAddedFileHunk(input.workdir, input.path);
    if (synthetic) {
      return {
        path: input.path,
        changeKind: input.changeKind,
        applyStatus: input.applyStatus,
        captureStatus: "captured",
        preRunStatus: input.preRunStatus,
        hunks: [synthetic]
      };
    }
  }

  try {
    const { stdout } = await execFileAsync("git", [
      "-C",
      input.workdir,
      "--literal-pathspecs",
      "diff",
      "HEAD",
      "--no-color",
      "--no-ext-diff",
      "--unified=3",
      "--",
      input.path
    ], { maxBuffer: MAX_DIFF_BYTES });
    const hunks = parseUnifiedDiffHunks(stdout);
    return {
      path: input.path,
      changeKind: input.changeKind,
      applyStatus: input.applyStatus,
      captureStatus: hunks.length > 0 ? "captured" : "unavailable",
      ...(hunks.length === 0 ? { statusMessage: "No local git diff hunks were available for this path." } : {}),
      preRunStatus: input.preRunStatus,
      hunks
    };
  } catch (error) {
    return {
      path: input.path,
      changeKind: input.changeKind,
      applyStatus: input.applyStatus,
      captureStatus: "unavailable",
      statusMessage: (error as Error).message,
      preRunStatus: input.preRunStatus,
      hunks: []
    };
  }
}

async function syntheticAddedFileHunk(workdir: string, relativePath: string): Promise<FileChangeHunk | null> {
  try {
    const filePath = path.join(workdir, relativePath);
    const content = await readFile(filePath, { encoding: "utf8", flag: "r" });
    if (Buffer.byteLength(content, "utf8") > MAX_SYNTHETIC_FILE_BYTES) return null;
    const lines = content.split(/\r?\n/);
    if (lines.at(-1) === "") lines.pop();
    return {
      oldStart: 0,
      oldLines: 0,
      newStart: 1,
      newLines: lines.length,
      heading: null,
      lines: lines.map((line, index) => ({
        kind: "add" as const,
        content: line,
        oldLine: null,
        newLine: index + 1
      }))
    };
  } catch {
    return null;
  }
}

export function parseUnifiedDiffHunks(diff: string): FileChangeHunk[] {
  const hunks: FileChangeHunk[] = [];
  let current: FileChangeHunk | null = null;
  let oldLine = 0;
  let newLine = 0;

  for (const line of diff.split(/\r?\n/)) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line);
    if (header) {
      current = {
        oldStart: Number(header[1]),
        oldLines: Number(header[2] ?? 1),
        newStart: Number(header[3]),
        newLines: Number(header[4] ?? 1),
        heading: header[5] ? header[5] : null,
        lines: []
      };
      oldLine = current.oldStart;
      newLine = current.newStart;
      hunks.push(current);
      continue;
    }
    if (!current || line === "\\ No newline at end of file" || line.length === 0) continue;
    const prefix = line[0];
    const content = line.slice(1);
    if (prefix === " ") {
      current.lines.push({ kind: "context", content, oldLine, newLine });
      oldLine += 1;
      newLine += 1;
    } else if (prefix === "-") {
      current.lines.push({ kind: "delete", content, oldLine, newLine: null });
      oldLine += 1;
    } else if (prefix === "+") {
      current.lines.push({ kind: "add", content, oldLine: null, newLine });
      newLine += 1;
    }
  }

  return hunks;
}

export function parsePorcelainStatus(stdout: string): Map<string, string> {
  const statuses = new Map<string, string>();
  const entries = stdout.split("\0").filter(Boolean);
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry || entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const statusCode = status.trim()[0];
    const filePath = entry.slice(3);
    if (filePath) statuses.set(filePath, status);
    if (statusCode === "R" || statusCode === "C") index += 1;
  }
  return statuses;
}

function normalizedApplyStatus(value: unknown): FileChangeArtifactFile["applyStatus"] {
  if (value === "completed" || value === "failed") return value;
  return "unknown";
}

function isSafeRelativePath(value: string): boolean {
  if (path.isAbsolute(value) || value.includes("\0")) return false;
  const normalized = path.normalize(value);
  return normalized !== "." && !normalized.startsWith("..") && !path.isAbsolute(normalized);
}

function summarizeArtifact(artifact: FileChangeArtifact): string {
  return artifact.files
    .map((file) => `${file.changeKind} ${file.path} (${file.hunks.length} hunks)`)
    .join("\n");
}

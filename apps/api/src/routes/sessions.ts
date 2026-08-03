import { execFile } from "node:child_process";
import { cp, lstat, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { type FastifyInstance, type FastifyRequest } from "fastify";
import {
  agentAdapterSchema,
  createSessionRequestSchema,
  runRequestSchema,
  sessionExecutionRequestSchema,
  type AgentAdapter,
  type SessionRecord,
  type TimelineEvent
} from "@signal-recycler/shared";
import { type createAgentAdapterRegistry } from "../services/agentAdapters.js";
import { type LazyContextIndexStore } from "../services/contextIndexRuntime.js";
import { processTurn } from "../services/turnProcessor.js";
import { type SignalRecyclerStore } from "../store.js";
import { type CodexRunner } from "../types.js";

const execFileAsync = promisify(execFile);
const MAX_GIT_OUTPUT_BYTES = 1_000_000;

export type RouteOptions = {
  store: SignalRecyclerStore;
  codexRunner: CodexRunner;
  projectId: string;
  workingDirectory: string;
  upstreamBaseUrl?: string;
  agentAdapterRegistry?: ReturnType<typeof createAgentAdapterRegistry>;
  contextIndexStore: LazyContextIndexStore;
};

export async function registerSessionRoutes(
  app: FastifyInstance,
  options: RouteOptions
): Promise<void> {
  const { projectId, workingDirectory } = options;

  app.post("/api/sessions", async (request) => {
    const parsed = createSessionRequestSchema.parse(request.body ?? {});
    return options.store.createSession({
      projectId,
      title: parsed.title ?? `Signal Recycler — ${path.basename(workingDirectory)}`
    });
  });

  app.get("/api/sessions", async () => options.store.listSessions(projectId));

  app.get("/api/firehose/events", async (request) => {
    const { limit: rawLimit } = request.query as { limit?: string };
    const limit = Number(rawLimit ?? 100);
    return options.store.listAllEventsForProject(projectId, Number.isFinite(limit) ? limit : 100);
  });

  app.post("/api/sessions/:id/run", async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = options.store.getSession(id);
    if (!session || session.projectId !== projectId) {
      return reply.code(404).send({ error: "Session not found" });
    }

    const parsed = runRequestSchema.parse(request.body);
    const artifactAdapter = adapterArtifactIdentity(parsed.adapter, options);
    options.store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: parsed.prompt,
      metadata: { phase: "input", adapter: artifactAdapter }
    });

    try {
      return await processTurn({
        store: options.store,
        codexRunner: options.codexRunner,
        projectId,
        sessionId: id,
        prompt: parsed.prompt,
        adapter: parsed.adapter,
        workingDirectory,
        getContextIndexStore: () => {
          const contextIndexStore = options.contextIndexStore.get();
          if (contextIndexStore.ok) return contextIndexStore.value;
          request.log.warn(
            `[signal-recycler] Context index unavailable for session envelope: ${contextIndexStore.error.message}`
          );
          return null;
        },
        ...(options.agentAdapterRegistry ? { agentAdapterRegistry: options.agentAdapterRegistry } : {})
      });
    } catch (error) {
      const message = (error as Error).message;
      options.store.createEvent({
        sessionId: id,
        category: "codex_event",
        title: "Codex run failed",
        body: message,
        metadata: { phase: "codex_error" }
      });
      request.log.error({ err: error }, "Codex run failed");
      return reply.code(502).send({ error: "Codex run failed", message });
    }
  });

  app.post("/api/sessions/:id/replay", async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = options.store.getSession(id);
    if (!session || session.projectId !== projectId) {
      return reply.code(404).send({ error: "Session not found" });
    }

    const artifact = sessionExecutionArtifact(options.store.listEvents(id));
    if (!artifact) {
      return reply.code(409).send({
        error: "Replay unavailable",
        message: "Session does not have a recorded user prompt artifact."
      });
    }

    const parsed = sessionExecutionRequestSchema.parse(request.body ?? {});
    const requestedAdapter = parsed.adapter ?? artifact.adapter;
    const adapter = adapterArtifactIdentity(requestedAdapter, options);
    const replaySession = options.store.createSession({
      projectId,
      title: prefixedSessionTitle("Replay", session.title)
    });
    options.store.createEvent({
      sessionId: replaySession.id,
      category: "codex_event",
      title: "User prompt",
      body: artifact.prompt,
      metadata: {
        phase: "input",
        replayOfSessionId: id,
        adapter
      }
    });

    try {
      const result = await runSessionArtifact({
        options,
        request,
        sessionId: replaySession.id,
        prompt: artifact.prompt,
        adapter: requestedAdapter,
        memoryMode: "with_memory"
      });
      options.store.createEvent({
        sessionId: id,
        category: "codex_event",
        title: "Replay created",
        body: `Replay session ${replaySession.id} created from the recorded prompt.`,
        metadata: { replaySessionId: replaySession.id }
      });
      return { sourceSessionId: id, replaySession, prompt: artifact.prompt, adapter, result };
    } catch (error) {
      const message = (error as Error).message;
      options.store.createEvent({
        sessionId: replaySession.id,
        category: "codex_event",
        title: "Replay failed",
        body: message,
        metadata: { phase: "codex_error", replayOfSessionId: id, adapter }
      });
      request.log.error({ err: error }, "Replay run failed");
      return reply.code(502).send({ error: "Replay failed", message });
    }
  });

  app.post("/api/sessions/:id/compare", async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = options.store.getSession(id);
    if (!session || session.projectId !== projectId) {
      return reply.code(404).send({ error: "Session not found" });
    }

    const artifact = sessionExecutionArtifact(options.store.listEvents(id));
    if (!artifact) {
      return reply.code(409).send({
        error: "Compare unavailable",
        message: "Session does not have a recorded user prompt artifact."
      });
    }

    const parsed = sessionExecutionRequestSchema.parse(request.body ?? {});
    const requestedAdapter = parsed.adapter ?? artifact.adapter;
    let resolvedAdapter: Exclude<AgentAdapter, "default">;
    try {
      resolvedAdapter = resolveRuntimeAdapter(requestedAdapter, options);
    } catch (error) {
      const message = (error as Error).message;
      request.log.error({ err: error }, "Compare adapter resolution failed");
      return reply.code(502).send({ error: "Compare failed", message });
    }
    if (resolvedAdapter !== "mock" && resolvedAdapter !== "codex_cli") {
      return reply.code(409).send({
        error: "Compare unavailable",
        message: "Compare requires an owned-session adapter with memory envelope support."
      });
    }

    let withMemorySession: SessionRecord | null = null;
    let withoutMemorySession: SessionRecord | null = null;

    try {
      withMemorySession = options.store.createSession({
        projectId,
        title: prefixedSessionTitle("Compare with memory", session.title)
      });
      const withMemory = await runCompareLeg({
        options,
        request,
        sourceSessionId: id,
        sessionId: withMemorySession.id,
        prompt: artifact.prompt,
        adapter: resolvedAdapter,
        mode: "with_memory"
      });
      withoutMemorySession = options.store.createSession({
        projectId,
        title: prefixedSessionTitle("Compare without memory", session.title)
      });
      const withoutMemory = await runCompareLeg({
        options,
        request,
        sourceSessionId: id,
        sessionId: withoutMemorySession.id,
        prompt: artifact.prompt,
        adapter: resolvedAdapter,
        mode: "without_memory"
      });
      options.store.createEvent({
        sessionId: id,
        category: "codex_event",
        title: "Compare completed",
        body: `Compared ${withMemorySession.id} with ${withoutMemorySession.id}.`,
        metadata: {
          withMemorySessionId: withMemorySession.id,
          withoutMemorySessionId: withoutMemorySession.id,
          adapter: resolvedAdapter
        }
      });
      return {
        sourceSessionId: id,
        prompt: artifact.prompt,
        adapter: resolvedAdapter,
        withMemory: { session: withMemorySession, result: withMemory },
        withoutMemory: { session: withoutMemorySession, result: withoutMemory },
        summary: {
          responsesDiffer: withMemory.finalResponse !== withoutMemory.finalResponse,
          withMemoryItems: withMemory.items.length,
          withoutMemoryItems: withoutMemory.items.length
        }
      };
    } catch (error) {
      const message = (error as Error).message;
      request.log.error({ err: error }, "Compare run failed");
      return reply.code(502).send({ error: "Compare failed", message });
    }
  });

  app.get("/api/sessions/:id/events", async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = options.store.getSession(id);
    if (!session || session.projectId !== projectId) {
      return reply.code(404).send({ error: "Session not found" });
    }
    if (request.headers.accept?.includes("text/event-stream")) {
      reply.hijack();
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive"
      });
      const bootstrapEventIds = new Set<string>();
      const bufferedBootstrapEvents: Array<ReturnType<typeof options.store.listEvents>[number]> = [];
      let bootstrapping = true;
      let closed = false;
      let unsubscribe: () => void = () => undefined;
      const closeStream = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        if (!reply.raw.destroyed && !reply.raw.writableEnded) {
          reply.raw.end();
        }
      };
      const writeFrame = (event: ReturnType<typeof options.store.listEvents>[number]) => {
        if (closed) return;
        const canContinue = reply.raw.write(`data: ${JSON.stringify(event)}\nid: ${event.id}\n\n`);
        if (!canContinue) closeStream();
      };
      const writeLiveEvent = (event: ReturnType<typeof options.store.listEvents>[number]) => {
        if (closed) return;
        if (bootstrapping) {
          bufferedBootstrapEvents.push(event);
          return;
        }
        writeFrame(event);
      };
      unsubscribe = options.store.subscribeToSessionEvents(id, writeLiveEvent);
      request.raw.on("close", closeStream);
      const { lastEventId: queryLastEventId } = request.query as {
        lastEventId?: string | string[];
      };
      const lastEventId =
        lastEventIdValue(request.headers["last-event-id"]) ?? lastEventIdValue(queryLastEventId);
      for (const event of eventsAfterLastEventId(options.store.listEvents(id), lastEventId)) {
        if (closed) break;
        bootstrapEventIds.add(event.id);
        writeFrame(event);
      }
      bootstrapping = false;
      for (const event of bufferedBootstrapEvents) {
        if (closed) break;
        if (bootstrapEventIds.has(event.id)) continue;
        writeFrame(event);
      }
      bootstrapEventIds.clear();
      bufferedBootstrapEvents.length = 0;
      return reply;
    }
    return options.store.listEvents(id);
  });
}

type SessionExecutionArtifact = {
  prompt: string;
  adapter: AgentAdapter;
};

function sessionExecutionArtifact(events: TimelineEvent[]): SessionExecutionArtifact | null {
  const promptEvent = [...events]
    .reverse()
    .find((event) => event.category === "codex_event" && event.title === "User prompt" && event.body.trim());
  if (!promptEvent) return null;

  return {
    prompt: promptEvent.body,
    adapter: adapterFromMetadata(promptEvent.metadata["adapter"]) ?? inferAdapterFromExecutionEvents(events) ?? "default"
  };
}

function inferAdapterFromExecutionEvents(events: TimelineEvent[]): AgentAdapter | null {
  for (const event of [...events].reverse()) {
    if (!isAdapterExecutionEvent(event)) continue;
    const adapter = adapterFromMetadata(event.metadata["adapter"]);
    if (adapter) return adapter;
  }
  return null;
}

function isAdapterExecutionEvent(event: TimelineEvent): boolean {
  return (
    event.category === "memory_injection" ||
    event.category === "context_injection" ||
    event.category === "context_rehydration"
  );
}

function adapterFromMetadata(value: unknown): AgentAdapter | null {
  const parsed = agentAdapterSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function resolveRuntimeAdapter(adapter: AgentAdapter, options: RouteOptions): Exclude<AgentAdapter, "default"> {
  if (options.agentAdapterRegistry) return options.agentAdapterRegistry.resolve(adapter).id;
  if (adapter === "default") return "codex_sdk";
  return adapter;
}

function adapterArtifactIdentity(adapter: AgentAdapter, options: RouteOptions): AgentAdapter {
  try {
    return resolveRuntimeAdapter(adapter, options);
  } catch {
    return adapter;
  }
}

function prefixedSessionTitle(prefix: string, title: string): string {
  return `${prefix}: ${title}`.slice(0, 120);
}

async function runCompareLeg(input: {
  options: RouteOptions;
  request: FastifyRequest;
  sourceSessionId: string;
  sessionId: string;
  prompt: string;
  adapter: AgentAdapter;
  mode: "with_memory" | "without_memory";
}) {
  input.options.store.createEvent({
    sessionId: input.sessionId,
    category: "codex_event",
    title: "User prompt",
    body: input.prompt,
    metadata: {
      phase: "input",
      compareOfSessionId: input.sourceSessionId,
      compareMode: input.mode,
      adapter: input.adapter
    }
  });
  const compareWorkdir = await createCompareWorkdir({
    sourceWorkingDirectory: input.options.workingDirectory,
    mode: input.mode
  });
  input.options.store.createEvent({
    sessionId: input.sessionId,
    category: "codex_event",
    title: compareWorkdir.isolated ? "Compare workdir isolated" : "Compare workdir isolation unavailable",
    body: compareWorkdir.message,
    metadata: {
      phase: "compare_workdir",
      compareOfSessionId: input.sourceSessionId,
      compareMode: input.mode,
      sourceWorkingDirectory: input.options.workingDirectory,
      workingDirectory: compareWorkdir.workingDirectory,
      isolated: compareWorkdir.isolated,
      strategy: compareWorkdir.strategy,
      ...(compareWorkdir.reason ? { reason: compareWorkdir.reason } : {})
    }
  });
  try {
    return await runSessionArtifact({
      options: input.options,
      request: input.request,
      sessionId: input.sessionId,
      prompt: input.prompt,
      adapter: input.adapter,
      memoryMode: input.mode,
      learningMode: "disabled",
      workingDirectory: compareWorkdir.workingDirectory
    });
  } catch (error) {
    const message = (error as Error).message;
    input.options.store.createEvent({
      sessionId: input.sessionId,
      category: "codex_event",
      title: "Compare failed",
      body: message,
      metadata: {
        phase: "codex_error",
        compareOfSessionId: input.sourceSessionId,
        compareMode: input.mode,
        adapter: input.adapter
      }
    });
    throw error;
  } finally {
    try {
      await compareWorkdir.cleanup();
    } catch (error) {
      input.request.log.warn({ err: error }, "Compare workdir cleanup failed");
    }
  }
}

async function runSessionArtifact(input: {
  options: RouteOptions;
  request: FastifyRequest;
  sessionId: string;
  prompt: string;
  adapter: AgentAdapter;
  memoryMode: "with_memory" | "without_memory";
  learningMode?: "enabled" | "disabled";
  workingDirectory?: string;
}) {
  return processTurn({
    store: input.options.store,
    codexRunner: input.options.codexRunner,
    projectId: input.options.projectId,
    sessionId: input.sessionId,
    prompt: input.prompt,
    adapter: input.adapter,
    memoryMode: input.memoryMode,
    ...(input.learningMode ? { learningMode: input.learningMode } : {}),
    workingDirectory: input.workingDirectory ?? input.options.workingDirectory,
    getContextIndexStore: () => {
      const contextIndexStore = input.options.contextIndexStore.get();
      if (contextIndexStore.ok) return contextIndexStore.value;
      input.request.log.warn(
        `[signal-recycler] Context index unavailable for session envelope: ${contextIndexStore.error.message}`
      );
      return null;
    },
    ...(input.options.agentAdapterRegistry ? { agentAdapterRegistry: input.options.agentAdapterRegistry } : {})
  });
}

type CompareWorkdir = {
  workingDirectory: string;
  isolated: boolean;
  strategy: "git_worktree" | "git_worktree_overlay" | "original_workdir";
  message: string;
  reason?: string;
  cleanup: () => Promise<void>;
};

async function createCompareWorkdir(input: {
  sourceWorkingDirectory: string;
  mode: "with_memory" | "without_memory";
}): Promise<CompareWorkdir> {
  const sourceWorkingDirectory = path.resolve(input.sourceWorkingDirectory);
  let tempParent: string | null = null;
  let worktreeRoot: string | null = null;
  let sourceRoot: string | null = null;

  try {
    const realSourceWorkingDirectory = await realpath(sourceWorkingDirectory);
    sourceRoot = await realpath(await gitOutput(realSourceWorkingDirectory, ["rev-parse", "--show-toplevel"]));
    const status = await gitRawOutput(sourceRoot, [
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--ignore-submodules=none"
    ]);
    const hasLocalChanges = status.length > 0;
    if (hasLocalChanges && (await hasDirtySubmodules(sourceRoot))) {
      return fallbackCompareWorkdir(
        sourceWorkingDirectory,
        "Source working directory has dirty submodules with local changes, so compare isolation was skipped to preserve the live baseline."
      );
    }
    if (hasLocalChanges && (await hasSubmoduleGitlinkChanges(sourceRoot))) {
      return fallbackCompareWorkdir(
        sourceWorkingDirectory,
        "Source working directory has submodule commit changes, so compare isolation was skipped to preserve the live baseline."
      );
    }
    const ignoredStatus = await gitRawOutput(sourceRoot, [
      "status",
      "--porcelain=v1",
      "-z",
      "--ignored=matching",
      "--ignore-submodules=none"
    ]);
    const hasIgnoredFiles = ignoredStatus.split("\0").some((entry) => entry.startsWith("!! "));
    if (hasIgnoredFiles && !hasLocalChanges) {
      return fallbackCompareWorkdir(
        sourceWorkingDirectory,
        "Source working directory has ignored files, so compare isolation was skipped to preserve the live baseline."
      );
    }

    await gitOutput(sourceRoot, ["rev-parse", "--verify", "HEAD"]);
    const relativeWorkdir = path.relative(sourceRoot, realSourceWorkingDirectory);
    if (relativeWorkdir.startsWith("..") || path.isAbsolute(relativeWorkdir)) {
      return fallbackCompareWorkdir(
        sourceWorkingDirectory,
        "Source working directory is outside the Git repository root."
      );
    }

    tempParent = await mkdtemp(path.join(os.tmpdir(), "signal-recycler-compare-"));
    worktreeRoot = path.join(tempParent, input.mode);
    await execGit(sourceRoot, ["worktree", "add", "--detach", worktreeRoot, "HEAD"]);
    if (hasLocalChanges) {
      await applySourceOverlay({ sourceRoot, worktreeRoot });
    }
    const workingDirectory = relativeWorkdir ? path.join(worktreeRoot, relativeWorkdir) : worktreeRoot;

    return {
      workingDirectory,
      isolated: true,
      strategy: hasLocalChanges ? "git_worktree_overlay" : "git_worktree",
      message: hasLocalChanges
        ? `Compare leg is running in isolated Git worktree ${workingDirectory} with a bounded dirty-source overlay.`
        : `Compare leg is running in isolated Git worktree ${workingDirectory}.`,
      cleanup: async () => {
        if (sourceRoot && worktreeRoot) {
          await execGit(sourceRoot, ["worktree", "remove", "--force", worktreeRoot]);
        }
        if (tempParent) await rm(tempParent, { recursive: true, force: true });
      }
    };
  } catch (error) {
    if (sourceRoot && worktreeRoot) {
      try {
        await execGit(sourceRoot, ["worktree", "remove", "--force", worktreeRoot]);
      } catch {
        // Best effort cleanup before falling back to the original workdir.
      }
    }
    if (tempParent) {
      try {
        await rm(tempParent, { recursive: true, force: true });
      } catch {
        // Best effort cleanup before falling back to the original workdir.
      }
    }
    return fallbackCompareWorkdir(sourceWorkingDirectory, (error as Error).message);
  }
}

function fallbackCompareWorkdir(workingDirectory: string, reason: string): CompareWorkdir {
  return {
    workingDirectory,
    isolated: false,
    strategy: "original_workdir",
    reason,
    message: `Compare leg is using the original working directory because isolation was unavailable: ${reason}`,
    cleanup: async () => undefined
  };
}

async function applySourceOverlay(input: { sourceRoot: string; worktreeRoot: string }): Promise<void> {
  const trackedPatch = await gitRawOutput(input.sourceRoot, ["diff", "--binary", "HEAD", "--"]);
  if (trackedPatch.length > 0) {
    const patchPath = path.join(path.dirname(input.worktreeRoot), "source-workdir.patch");
    await writeFile(patchPath, trackedPatch, "utf8");
    await execGit(input.worktreeRoot, ["apply", "--binary", "--whitespace=nowarn", patchPath]);
  }

  const untrackedOutput = await gitRawOutput(input.sourceRoot, ["ls-files", "--others", "--exclude-standard", "-z"]);
  for (const relativePath of splitNullOutput(untrackedOutput)) {
    const sourcePath = path.join(input.sourceRoot, relativePath);
    const targetPath = path.join(input.worktreeRoot, relativePath);
    if (!isPathInside(input.sourceRoot, sourcePath) || !isPathInside(input.worktreeRoot, targetPath)) {
      throw new Error(`Refusing to copy unsafe untracked path into compare overlay: ${relativePath}`);
    }
    const sourceStats = await lstat(sourcePath);
    await mkdir(path.dirname(targetPath), { recursive: true });
    await cp(sourcePath, targetPath, {
      errorOnExist: true,
      force: false,
      recursive: sourceStats.isDirectory(),
      verbatimSymlinks: true
    });
  }
}

async function hasDirtySubmodules(sourceRoot: string): Promise<boolean> {
  const submodulePathKeys = (
    await gitRawOutput(sourceRoot, [
      "config",
      "--file",
      ".gitmodules",
      "--name-only",
      "--get-regexp",
      "^submodule\\..*\\.path$"
    ]).catch(() => "")
  )
    .split("\n")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  for (const submodulePathKey of submodulePathKeys) {
    const submodulePath = await gitOutput(sourceRoot, ["config", "--file", ".gitmodules", "--get", submodulePathKey]);
    let submoduleRoot: string;
    try {
      submoduleRoot = await realpath(path.resolve(sourceRoot, submodulePath));
    } catch {
      continue;
    }
    if (!isPathInside(sourceRoot, submoduleRoot)) continue;
    const superprojectRoot = await gitOutput(submoduleRoot, ["rev-parse", "--show-superproject-working-tree"]).catch(
      () => ""
    );
    if (!superprojectRoot) continue;
    const realSuperprojectRoot = await realpath(superprojectRoot).catch(() => "");
    if (realSuperprojectRoot !== sourceRoot) continue;
    const status = await gitRawOutput(submoduleRoot, [
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--ignore-submodules=none"
    ]).catch(() => "");
    if (status.length > 0) return true;
  }
  return false;
}

async function hasSubmoduleGitlinkChanges(sourceRoot: string): Promise<boolean> {
  const rawDiff = await gitRawOutput(sourceRoot, ["diff", "--raw", "-z", "--ignore-submodules=none", "HEAD", "--"]);
  return splitNullOutput(rawDiff).some((entry) => {
    if (!entry.startsWith(":")) return false;
    const [oldMode, newMode] = entry.slice(1).split(" ", 2);
    return oldMode === "160000" || newMode === "160000";
  });
}

function splitNullOutput(output: string): string[] {
  return output.split("\0").filter((entry) => entry.length > 0);
}

function isPathInside(root: string, candidate: string): boolean {
  const relativePath = path.relative(root, candidate);
  return relativePath === "" || (!relativePath.startsWith("..") && !path.isAbsolute(relativePath));
}

async function gitOutput(cwd: string, args: string[]): Promise<string> {
  return (await gitRawOutput(cwd, args)).trim();
}

async function gitRawOutput(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    maxBuffer: MAX_GIT_OUTPUT_BYTES
  });
  return stdout;
}

async function execGit(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    maxBuffer: MAX_GIT_OUTPUT_BYTES
  });
}

function lastEventIdValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function eventsAfterLastEventId<T extends { id: string }>(events: T[], lastEventId: string | null): T[] {
  if (!lastEventId) return events;
  const lastEventIndex = events.findIndex((event) => event.id === lastEventId);
  return lastEventIndex >= 0 ? events.slice(lastEventIndex + 1) : events;
}

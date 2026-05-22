import path from "node:path";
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
  return event.category === "memory_injection" || event.category === "context_injection";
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
  try {
    return await runSessionArtifact({
      options: input.options,
      request: input.request,
      sessionId: input.sessionId,
      prompt: input.prompt,
      adapter: input.adapter,
      memoryMode: input.mode,
      learningMode: "disabled"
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
    workingDirectory: input.options.workingDirectory,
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

function lastEventIdValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function eventsAfterLastEventId<T extends { id: string }>(events: T[], lastEventId: string | null): T[] {
  if (!lastEventId) return events;
  const lastEventIndex = events.findIndex((event) => event.id === lastEventId);
  return lastEventIndex >= 0 ? events.slice(lastEventIndex + 1) : events;
}

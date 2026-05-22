import path from "node:path";
import { type FastifyInstance } from "fastify";
import { createSessionRequestSchema, runRequestSchema } from "@signal-recycler/shared";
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
    options.store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: parsed.prompt,
      metadata: { phase: "input" }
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
      const writeEvent = (event: ReturnType<typeof options.store.listEvents>[number]) => {
        if (closed) return;
        if (bootstrapping) {
          if (bootstrapEventIds.has(event.id)) return;
          bootstrapEventIds.add(event.id);
        }
        const canContinue = reply.raw.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`);
        if (!canContinue) closeStream();
      };
      unsubscribe = options.store.subscribeToSessionEvents(id, writeEvent);
      request.raw.on("close", closeStream);
      const lastEventId = lastEventIdHeaderValue(request.headers["last-event-id"]);
      for (const event of eventsAfterLastEventId(options.store.listEvents(id), lastEventId)) {
        if (closed) break;
        writeEvent(event);
      }
      bootstrapEventIds.clear();
      bootstrapping = false;
      return reply;
    }
    return options.store.listEvents(id);
  });
}

function lastEventIdHeaderValue(header: string | string[] | undefined): string | null {
  if (Array.isArray(header)) return header[0] ?? null;
  return header ?? null;
}

function eventsAfterLastEventId<T extends { id: string }>(events: T[], lastEventId: string | null): T[] {
  if (!lastEventId) return events;
  const lastEventIndex = events.findIndex((event) => event.id === lastEventId);
  return lastEventIndex >= 0 ? events.slice(lastEventIndex + 1) : events;
}

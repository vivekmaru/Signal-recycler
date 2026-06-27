import type {
  MemoryRecord,
  SessionRecord,
  TimelineEvent,
} from "@signal-recycler/shared";
import type { SessionStatus, SessionSummary } from "../types";
import { formatDuration } from "./format";

export function summarizeSession(
  session: SessionRecord,
  events: TimelineEvent[],
  memories: MemoryRecord[] = [],
): SessionSummary {
  const sessionEvents = events
    .filter((event) => event.sessionId === session.id)
    // ⚡ Bolt: Use direct string comparison for ISO-8601 timestamps instead of Date.parse() to avoid O(N log N) parse overhead
    .sort((left, right) =>
      left.createdAt < right.createdAt
        ? -1
        : left.createdAt > right.createdAt
          ? 1
          : 0,
    );
  const hasError = sessionEvents.some(
    (event) =>
      event.metadata["phase"] === "codex_error" || /failed/i.test(event.title),
  );
  const hasPendingMemory = memories.some(
    (memory) =>
      memory.status === "pending" &&
      memoryBelongsToSession(memory, session.id, sessionEvents),
  );
  const hasInput = sessionEvents.some(
    (event) =>
      event.category === "codex_event" && event.metadata["phase"] === "input",
  );
  const hasTerminal = sessionEvents.some(isTerminalSessionEvent);
  const hasRunning = hasInput && !hasTerminal;
  const status: SessionStatus = hasError
    ? "failed"
    : hasPendingMemory
      ? "needs_review"
      : hasRunning
        ? "running"
        : "done";
  const memoryIn = sessionEvents.reduce((sum, event) => {
    if (event.category !== "memory_injection") return sum;
    const ids = event.metadata["memoryIds"];
    return sum + (Array.isArray(ids) ? ids.length : 0);
  }, 0);
  const newMemory = sessionEvents.filter(
    (event) => event.category === "rule_candidate",
  ).length;
  const adapterEvent = sessionEvents.find(
    (event) => typeof event.metadata["adapter"] === "string",
  );

  return {
    session,
    title: session.title,
    status,
    adapter: String(adapterEvent?.metadata["adapter"] ?? "default"),
    startedAt: session.createdAt,
    durationLabel: formatDuration(
      session.createdAt,
      sessionEvents.at(-1)?.createdAt,
    ),
    memoryIn,
    newMemory,
    tokenDelta: deriveTokenDelta(sessionEvents),
    eventCount: sessionEvents.length,
  };
}

export function buildDashboardMetrics(input: {
  sessions: SessionRecord[];
  events: TimelineEvent[];
  eventsBySession?: Map<string, TimelineEvent[]>;
  memories: MemoryRecord[];
}) {
  let eventsBySession = input.eventsBySession;
  if (!eventsBySession) {
    eventsBySession = new Map<string, TimelineEvent[]>();
    for (const event of input.events) {
      const group = eventsBySession.get(event.sessionId);
      if (group) group.push(event);
      else eventsBySession.set(event.sessionId, [event]);
    }
  }

  return {
    activeSessions: input.sessions.filter(
      (session) =>
        summarizeSession(
          session,
          eventsBySession.get(session.id) ?? [],
          input.memories,
        ).status === "running",
    ).length,
    approvedMemory: input.memories.filter(
      (memory) => memory.status === "approved" && !memory.supersededBy,
    ).length,
    pendingMemory: input.memories.filter(
      (memory) => memory.status === "pending",
    ).length,
    recentContextEvents: input.events.filter((event) =>
      [
        "memory_retrieval",
        "memory_injection",
        "context_retrieval",
        "context_injection",
        "compression_result",
      ].includes(event.category),
    ).length,
  };
}

function memoryBelongsToSession(
  memory: MemoryRecord,
  sessionId: string,
  sessionEvents: TimelineEvent[],
): boolean {
  if (memory.source.kind === "event" && memory.source.sessionId === sessionId)
    return true;
  return Boolean(
    memory.sourceEventId &&
    sessionEvents.some((event) => event.id === memory.sourceEventId),
  );
}

function isTerminalSessionEvent(event: TimelineEvent): boolean {
  if (event.metadata["phase"] === "codex_error") return true;
  return (
    event.category === "codex_event" && /codex response/i.test(event.title)
  );
}

export function deriveTokenDelta(events: TimelineEvent[]): number {
  return events.reduce((sum, event) => {
    if (event.category !== "compression_result") return sum;
    const tokensRemoved = event.metadata["tokensRemoved"];
    if (typeof tokensRemoved !== "number" || !Number.isFinite(tokensRemoved))
      return sum;
    return sum - tokensRemoved;
  }, 0);
}

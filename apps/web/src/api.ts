import type {
  AgentAdapter,
  ContextChunk,
  ContextIndexStatus,
  ContextRetrievalRequest,
  ContextRetrievalResult,
  EvalReportSummary,
  FileChangeArtifact,
  MemoryRecord,
  MemoryRetrievalResult,
  MemoryUsage,
  PlaybookRule,
  SessionRecord,
  TimelineEvent
} from "@signal-recycler/shared";

export type ApiConfig = {
  projectId: string;
  workingDirectory: string;
  workingDirectoryBasename: string;
  availableAdapters: AgentAdapter[];
  defaultAdapter: Exclude<AgentAdapter, "default">;
  database: {
    basename: string | null;
    isSmoke: boolean;
  };
};

export async function fetchConfig(): Promise<ApiConfig> {
  return readJson(await fetch("/api/config"));
}

export type RunResult = {
  finalResponse: string;
  items: unknown[];
  fileChangeArtifacts?: FileChangeArtifact[];
  candidateRules: PlaybookRule[];
};

export type MemoryAuditResult = {
  memory: MemoryRecord;
  usages: MemoryUsage[];
};

export type MemoryRetrievalPreview = MemoryRetrievalResult;
export type ContextRetrievalPreview = ContextRetrievalResult;

export async function createSession(title?: string): Promise<SessionRecord> {
  const response = await fetch("/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title })
  });
  return readJson(response);
}

export async function listSessions(): Promise<SessionRecord[]> {
  return readJson(await fetch("/api/sessions"));
}

export async function listRules(): Promise<PlaybookRule[]> {
  return readJson(await fetch("/api/rules"));
}

export async function listMemories(): Promise<MemoryRecord[]> {
  return readJson(await fetch("/api/memories"));
}

export async function fetchMemoryAudit(id: string): Promise<MemoryAuditResult> {
  return readJson(await fetch(`/api/memories/${id}/audit`));
}

export async function previewMemoryRetrieval(input: {
  prompt: string;
  limit?: number;
}): Promise<MemoryRetrievalPreview> {
  const response = await fetch("/api/memory/retrieve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input)
  });
  return readJson(response);
}

export async function fetchContextIndexStatus(): Promise<ContextIndexStatus> {
  return readJson(await fetch("/api/context-index/status"));
}

export async function reindexContextIndex(): Promise<ContextIndexStatus> {
  return readJson(await fetch("/api/context-index/reindex", { method: "POST" }));
}

export async function retrieveContextIndex(input: ContextRetrievalRequest): Promise<ContextRetrievalPreview> {
  const response = await fetch("/api/context-index/retrieve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input)
  });
  return readJson(response);
}

export async function fetchContextChunk(chunkId: string): Promise<ContextChunk> {
  return readJson(await fetch(`/api/context-index/chunks/${encodeURIComponent(chunkId)}`));
}

export async function fetchEvalReport(): Promise<EvalReportSummary> {
  return readJson(await fetch("/api/evals/report"));
}

export async function createManualRule(input: {
  category: string;
  rule: string;
  reason: string;
}): Promise<PlaybookRule> {
  const response = await fetch("/api/rules", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input)
  });
  return readJson(response);
}

export async function listEvents(sessionId: string): Promise<TimelineEvent[]> {
  return readJson(await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/events`));
}

export function openSessionEventStream(sessionId: string, lastEventId?: string | null): EventSource | null {
  if (typeof EventSource === "undefined") return null;
  const path = `/api/sessions/${encodeURIComponent(sessionId)}/events`;
  const query = lastEventId ? `?lastEventId=${encodeURIComponent(lastEventId)}` : "";
  return new EventSource(`${path}${query}`);
}

export async function listFirehose(limit = 100): Promise<TimelineEvent[]> {
  return readJson(await fetch(`/api/firehose/events?limit=${limit}`));
}

export async function runSession(
  sessionId: string,
  prompt: string,
  adapter: AgentAdapter = "default"
): Promise<RunResult> {
  const response = await fetch(`/api/sessions/${sessionId}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, adapter })
  });
  return readJson(response);
}

export type SessionReplayResult = {
  sourceSessionId: string;
  replaySession: SessionRecord;
  prompt: string;
  adapter: AgentAdapter;
  result: RunResult;
};

export type SessionCompareResult = {
  sourceSessionId: string;
  prompt: string;
  adapter: AgentAdapter;
  withMemory: {
    session: SessionRecord;
    result: RunResult;
  };
  withoutMemory: {
    session: SessionRecord;
    result: RunResult;
  };
  summary: {
    responsesDiffer: boolean;
    withMemoryItems: number;
    withoutMemoryItems: number;
  };
};

export async function replaySession(sessionId: string): Promise<SessionReplayResult> {
  const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/replay`, { method: "POST" });
  return readJson(response);
}

export async function compareSession(sessionId: string): Promise<SessionCompareResult> {
  const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/compare`, { method: "POST" });
  return readJson(response);
}

export async function approveRule(id: string): Promise<PlaybookRule> {
  return readJson(await fetch(`/api/rules/${id}/approve`, { method: "POST" }));
}

export async function rejectRule(id: string): Promise<PlaybookRule> {
  return readJson(await fetch(`/api/rules/${id}/reject`, { method: "POST" }));
}

export type DemoPhaseResult = {
  sessionId: string;
  prompt: string;
  finalResponse: string;
  items: number;
  durationMs: number;
  rulesCreated?: number;
};

export type DemoRunResult = {
  phase1: DemoPhaseResult;
  phase2: DemoPhaseResult;
};

export async function runDemo(): Promise<DemoRunResult> {
  const response = await fetch("/api/demo/run", { method: "POST" });
  return readJson(response);
}

export async function resetMemory(): Promise<{
  rulesDeleted: number;
  eventsDeleted: number;
  sessionsDeleted: number;
  memoryUsagesDeleted: number;
}> {
  return readJson(await fetch("/api/memory/reset", { method: "POST" }));
}

export async function exportPlaybook(): Promise<string> {
  const response = await fetch("/api/playbook/export");
  if (!response.ok) throw new Error(await response.text());
  return response.text();
}

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error(await response.text());
  return response.json() as Promise<T>;
}

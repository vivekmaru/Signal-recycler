import type {
  AgentAdapter,
  ContextChunk,
  ContextIndexStatus,
  ContextIndexReadiness,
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
  contextIndex: ContextIndexReadiness;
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
  if (!response.ok) throw await ApiError.fromResponse(response);
  return response.text();
}

export class ApiError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly userMessage: string;
  readonly debugDetail: string;
  readonly responseBody: string;
  readonly payload: unknown;

  private constructor(input: {
    status: number;
    statusText: string;
    userMessage: string;
    debugDetail: string;
    responseBody: string;
    payload: unknown;
  }) {
    super(input.userMessage);
    this.name = "ApiError";
    this.status = input.status;
    this.statusText = input.statusText;
    this.userMessage = input.userMessage;
    this.debugDetail = input.debugDetail;
    this.responseBody = input.responseBody;
    this.payload = input.payload;
  }

  static async fromResponse(response: Response): Promise<ApiError> {
    const responseBody = await response.text();
    const payload = parseErrorPayload(responseBody, response.headers.get("content-type"));
    const userMessage = conciseErrorMessage(payload) ?? statusErrorMessage(response);
    const debugDetail = debugErrorDetail(payload, responseBody, response);
    return new ApiError({
      status: response.status,
      statusText: response.statusText,
      userMessage,
      debugDetail,
      responseBody,
      payload
    });
  }
}

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) throw await ApiError.fromResponse(response);
  return response.json() as Promise<T>;
}

function parseErrorPayload(responseBody: string, contentType: string | null): unknown {
  const body = responseBody.trim();
  if (!body) return null;
  if (!contentType?.includes("json") && !body.startsWith("{") && !body.startsWith("[")) return null;

  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

function conciseErrorMessage(payload: unknown): string | null {
  if (!isRecord(payload)) return null;

  const directMessage = firstString(payload, ["error", "message", "title"]);
  if (directMessage) return directMessage;

  const nestedError = payload["error"];
  if (isRecord(nestedError)) return firstString(nestedError, ["message", "title", "code"]);

  return null;
}

function debugErrorDetail(payload: unknown, responseBody: string, response: Response): string {
  if (responseBody.trim()) return responseBody;
  if (payload !== null) return JSON.stringify(payload);
  return statusErrorMessage(response);
}

function statusErrorMessage(response: Response): string {
  const statusText = response.statusText ? ` ${response.statusText}` : "";
  return `Request failed with status ${response.status}${statusText}.`;
}

function firstString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

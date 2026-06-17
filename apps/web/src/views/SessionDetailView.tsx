import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GitCompare, OctagonX, RotateCcw, Search } from "lucide-react";
import type {
  AgentAdapter,
  FileChangeArtifact,
  FileChangeArtifactFile,
  FileChangeLine,
  MemoryRecord,
  SessionRecord,
  TimelineEvent,
} from "@signal-recycler/shared";
import type {
  MemoryAuditResult,
  MemoryRetrievalPreview,
  SessionCompareResult,
  SessionReplayResult,
} from "../api";
import { fetchMemoryAudit, previewMemoryRetrieval } from "../api";
import { Badge, type BadgeTone } from "../components/Badge";
import { Button } from "../components/Button";
import { InspectorPanel } from "../components/InspectorPanel";
import { MemoryAuditPanel } from "../components/MemoryAuditPanel";
import { MetricTile } from "../components/MetricTile";
import { Timeline } from "../components/Timeline";
import {
  groupCandidateEvents,
  type CandidateEventGroup,
} from "../lib/eventPresenters";
import { formatDateTime, formatTokenDelta } from "../lib/format";
import { summarizeSdkSession } from "../lib/sdkEventPresenters";
import {
  buildMemoryPreviewRows,
  compareAdapterSupported,
  runAdapterOptions,
  sessionExecutionArtifactFromEvents,
  type SessionExecutionArtifact,
} from "../lib/sessionRunPresenters";
import { summarizeSession } from "../lib/sessionPresenters";
import type { InspectorSelection } from "../types";

type SessionTab = "timeline" | "context" | "diff" | "candidates";

const contextCategories = new Set<TimelineEvent["category"]>([
  "memory_retrieval",
  "memory_injection",
  "context_retrieval",
  "context_injection",
  "compression_result",
]);

export function SessionDetailView({
  session,
  events,
  eventsLoading,
  eventsError,
  memories,
  availableAdapters,
  defaultAdapter,
  runRunning,
  runError,
  onBack,
  onCompareSession,
  onOpenContextChunk,
  onRunPrompt,
  onReplaySession,
  onRetryEvents,
}: {
  session: SessionRecord | null;
  events: TimelineEvent[];
  eventsLoading: boolean;
  eventsError: string | null;
  memories: MemoryRecord[];
  availableAdapters: AgentAdapter[];
  defaultAdapter: Exclude<AgentAdapter, "default">;
  runRunning: boolean;
  runError: string | null;
  onBack: () => void;
  onCompareSession: () => Promise<SessionCompareResult>;
  onOpenContextChunk: (chunkId: string) => void;
  onRunPrompt: (prompt: string, adapter: AgentAdapter) => Promise<void>;
  onReplaySession: () => Promise<SessionReplayResult>;
  onRetryEvents: () => void;
}) {
  const [selectedEventId, setSelectedEventId] = useState<string | null>(
    events[0]?.id ?? null,
  );
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);
  const [inspectorMode, setInspectorMode] = useState<
    "event" | "memory" | "session"
  >("event");
  const [tab, setTab] = useState<SessionTab>("timeline");
  const [memoryAudit, setMemoryAudit] = useState<MemoryAuditResult | null>(
    null,
  );
  const [memoryAuditLoading, setMemoryAuditLoading] = useState(false);
  const [memoryAuditError, setMemoryAuditError] = useState<string | null>(null);
  const [compareResult, setCompareResult] =
    useState<SessionCompareResult | null>(null);
  const [sessionActionError, setSessionActionError] = useState<string | null>(
    null,
  );
  const [compareRunning, setCompareRunning] = useState(false);
  const [replayRunning, setReplayRunning] = useState(false);

  useEffect(() => {
    if (events.length === 0) {
      setSelectedEventId(null);
      setInspectorMode("session");
      return;
    }

    if (
      !selectedEventId ||
      !events.some((event) => event.id === selectedEventId)
    ) {
      setSelectedEventId(events[0]?.id ?? null);
      setInspectorMode("event");
    }
  }, [events, selectedEventId]);

  const handleSelectEvent = useCallback((event: TimelineEvent) => {
    setSelectedEventId(event.id);
    setSelectedMemoryId(null);
    setInspectorMode("event");
  }, []);

  const summary = useMemo(
    () => (session ? summarizeSession(session, events, memories) : null),
    [events, memories, session],
  );
  const sdkSummary = useMemo(() => summarizeSdkSession(events), [events]);
  // ⚡ Bolt: Memoize array searches to prevent redundant calculations when view state (like tab selection) changes.
  const selectedEvent = useMemo(
    () => events.find((event) => event.id === selectedEventId) ?? null,
    [events, selectedEventId],
  );
  const selectedMemory = useMemo(
    () => memories.find((memory) => memory.id === selectedMemoryId) ?? null,
    [memories, selectedMemoryId],
  );
  const selectedMemoryIdForAudit =
    inspectorMode === "memory" ? (selectedMemory?.id ?? null) : null;
  // ⚡ Bolt: Memoize filter and group calculations on the timeline events array to avoid an O(N) penalty on every React re-render.
  const retrievalEvents = useMemo(
    () =>
      events.filter(
        (event) =>
          event.category === "memory_retrieval" ||
          event.category === "context_retrieval",
      ),
    [events],
  );
  const injectionEvents = useMemo(
    () => events.filter((event) => event.category === "memory_injection"),
    [events],
  );
  const contextEvents = useMemo(
    () => events.filter((event) => contextCategories.has(event.category)),
    [events],
  );
  const candidateGroups = useMemo(() => groupCandidateEvents(events), [events]);
  const candidateEventCount = useMemo(
    () =>
      candidateGroups.reduce((count, group) => count + group.events.length, 0),
    [candidateGroups],
  );
  const executionArtifact = useMemo(
    () => sessionExecutionArtifactFromEvents(events),
    [events],
  );
  const canReplay = Boolean(executionArtifact);
  const canCompare = compareAdapterSupported(
    executionArtifact?.adapter ?? null,
    defaultAdapter,
  );
  const actionRunning = compareRunning || replayRunning;
  const selection: InspectorSelection =
    inspectorMode === "memory" && selectedMemory
      ? { type: "memory", memory: selectedMemory }
      : inspectorMode === "event" && selectedEvent
        ? { type: "event", event: selectedEvent }
        : session
          ? { type: "session", session }
          : { type: "empty" };

  useEffect(() => {
    if (!selectedMemoryIdForAudit) {
      setMemoryAudit(null);
      setMemoryAuditError(null);
      setMemoryAuditLoading(false);
      return;
    }

    let cancelled = false;
    setMemoryAudit(null);
    setMemoryAuditError(null);
    setMemoryAuditLoading(true);

    fetchMemoryAudit(selectedMemoryIdForAudit)
      .then((result) => {
        if (!cancelled) setMemoryAudit(result);
      })
      .catch((error: unknown) => {
        if (!cancelled) setMemoryAuditError(errorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setMemoryAuditLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedMemoryIdForAudit]);

  useEffect(() => {
    setCompareResult(null);
    setSessionActionError(null);
    setCompareRunning(false);
    setReplayRunning(false);
  }, [session?.id]);

  function selectMemory(memoryId: string) {
    setSelectedMemoryId(memoryId);
    setInspectorMode("memory");
  }

  async function runCompare() {
    if (!canCompare || compareRunning || replayRunning) return;

    setCompareRunning(true);
    setSessionActionError(null);
    try {
      const result = await onCompareSession();
      setCompareResult(result);
      setTab("diff");
    } catch (error: unknown) {
      setSessionActionError(errorMessage(error));
    } finally {
      setCompareRunning(false);
    }
  }

  async function runReplay() {
    if (!canReplay || compareRunning || replayRunning) return;

    setReplayRunning(true);
    setSessionActionError(null);
    try {
      await onReplaySession();
    } catch (error: unknown) {
      setSessionActionError(errorMessage(error));
      setReplayRunning(false);
    }
  }

  if (!session || !summary) {
    return (
      <div className="p-6">
        <div className="rounded-md border border-dashed border-stone-300 bg-white p-6 text-sm text-stone-500">
          No session is selected yet. Open a session from the sessions list to
          inspect timeline and context envelope data.
          <div className="mt-4">
            <Button onClick={onBack}>Open sessions</Button>
          </div>
        </div>
      </div>
    );
  }

  if (eventsLoading || eventsError) {
    return (
      <SessionEventsState
        error={eventsError}
        loading={eventsLoading}
        onBack={onBack}
        onRetryEvents={onRetryEvents}
        session={session}
      />
    );
  }

  return (
    <div className="grid min-h-[calc(100vh-3.5rem)] grid-rows-[auto_minmax(0,1fr)]">
      <header className="border-b border-stone-200 bg-white">
        <div className="flex flex-wrap items-start justify-between gap-4 px-6 py-4">
          <div className="min-w-0">
            <button
              className="mb-2 text-sm text-stone-500 hover:text-stone-950"
              onClick={onBack}
              type="button"
            >
              Back to sessions
            </button>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="truncate text-xl font-semibold text-stone-950">
                {session.title}
              </h1>
              <Badge>{session.id}</Badge>
              <Badge tone={statusTone(summary.status)}>
                {summary.status.replaceAll("_", " ")}
              </Badge>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-stone-500">
              <span>
                adapter{" "}
                <span className="font-mono text-stone-900">
                  {summary.adapter}
                </span>
              </span>
              {sdkSummary.codexThreadId ? (
                <span>
                  codex thread{" "}
                  <span className="font-mono text-stone-900">
                    {sdkSummary.codexThreadId}
                  </span>
                </span>
              ) : null}
              {sdkSummary.lifecycle !== "none" ? (
                <span>
                  sdk session{" "}
                  <span className="font-mono text-stone-900">
                    {sdkLifecycleLabel(sdkSummary.lifecycle)}
                  </span>
                </span>
              ) : null}
              <span>
                started{" "}
                <span className="font-mono text-stone-900">
                  {formatDateTime(session.createdAt)}
                </span>
              </span>
              <span>
                duration{" "}
                <span className="font-mono text-stone-900">
                  {summary.durationLabel}
                </span>
              </span>
            </div>
          </div>
          <div className="flex max-w-xl flex-col items-start gap-2 sm:items-end">
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!canCompare || actionRunning}
                onClick={() => void runCompare()}
                title={compareButtonTitle(executionArtifact, canCompare)}
              >
                <GitCompare size={16} />
                {compareRunning ? "Comparing..." : "Compare"}
              </Button>
              <Button
                disabled={!canReplay || actionRunning}
                onClick={() => void runReplay()}
                title={
                  canReplay
                    ? "Replay this session from its recorded prompt."
                    : "Replay requires a recorded user prompt."
                }
              >
                <RotateCcw size={16} />
                {replayRunning ? "Replaying..." : "Replay"}
              </Button>
              <Button
                disabled
                title="Abort is disabled; no running-session abort API exists yet."
                variant="danger"
              >
                <OctagonX size={16} />
                Abort
              </Button>
            </div>
            {sessionActionError ? (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                {sessionActionError}
              </div>
            ) : null}
          </div>
        </div>
        <div className="grid gap-3 border-t border-stone-200 bg-stone-50 p-3 md:grid-cols-3 xl:grid-cols-6">
          <MetricTile
            label="Memories injected"
            value={summary.memoryIn}
            detail={`${injectionEvents.length} injection events`}
          />
          <MetricTile
            label="Retrieval events"
            value={retrievalEvents.length}
            detail="selected and skipped context"
          />
          <MetricTile
            label="SDK events"
            value={sdkSummary.eventCount}
            detail={`${sdkSummary.itemCount} item events`}
          />
          <MetricTile
            label="SDK tokens"
            value={`${sdkSummary.totalInputTokens} / ${sdkSummary.totalOutputTokens}`}
            detail="input / output"
          />
          <MetricTile
            label="New memory"
            value={candidateGroups.length}
            detail={
              candidateEventCount
                ? `${candidateEventCount} candidate events`
                : "none"
            }
          />
          <MetricTile
            label="Token delta"
            value={formatTokenDelta(summary.tokenDelta)}
            detail="compression result events"
          />
        </div>
        <SessionContinuationPanel
          availableAdapters={availableAdapters}
          runError={runError}
          running={runRunning}
          session={session}
          onRunPrompt={onRunPrompt}
        />
        <nav
          className="flex gap-1 overflow-x-auto border-t border-stone-200 px-6"
          role="tablist"
        >
          {[
            ["timeline", `Timeline ${events.length}`],
            ["context", `Context envelope ${contextEvents.length}`],
            ["diff", "Diff preview"],
            ["candidates", `Memory candidates ${candidateGroups.length}`],
          ].map(([id, label]) => (
            <button
              aria-controls={`session-tabpanel-${id}`}
              aria-selected={tab === id}
              className={`shrink-0 border-b-2 px-3 py-3 text-sm ${
                tab === id
                  ? "border-amber-500 font-semibold text-stone-950"
                  : "border-transparent text-stone-500"
              }`}
              id={`session-tab-${id}`}
              key={id}
              onClick={() => setTab(id as SessionTab)}
              role="tab"
              type="button"
            >
              {label}
            </button>
          ))}
        </nav>
      </header>
      <div className="grid min-h-0 xl:grid-cols-[minmax(0,1fr)_390px]">
        <section
          aria-labelledby={`session-tab-${tab}`}
          className="sr-scrollbar min-h-0 overflow-auto p-6"
          id={`session-tabpanel-${tab}`}
          role="tabpanel"
        >
          {tab === "timeline" ? (
            <Timeline
              events={events}
              selectedEventId={
                inspectorMode === "event" ? selectedEventId : null
              }
              onSelectEvent={handleSelectEvent}
            />
          ) : null}
          {tab === "context" ? (
            <ContextEnvelopePreview
              events={contextEvents}
              memories={memories}
              onOpenContextChunk={onOpenContextChunk}
              onSelectEvent={handleSelectEvent}
              onSelectMemory={selectMemory}
            />
          ) : null}
          {tab === "diff" ? (
            compareResult ? (
              <CompareResultPanel result={compareResult} />
            ) : (
              <PreviewEmpty
                body="Run Compare from a mock or Codex CLI session with a recorded prompt to execute with-memory and without-memory runs."
                title="Compare results"
              />
            )
          ) : null}
          {tab === "candidates" ? (
            <CandidateList
              groups={candidateGroups}
              memories={memories}
              onSelectEvent={handleSelectEvent}
              onSelectMemory={(memoryId) => {
                selectMemory(memoryId);
              }}
            />
          ) : null}
        </section>
        <div className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto]">
          <InspectorPanel selection={selection} />
          <MemoryAuditPanel
            audit={memoryAudit}
            error={memoryAuditError}
            loading={memoryAuditLoading}
            selected={selectedMemoryIdForAudit ? selectedMemory : null}
          />
        </div>
      </div>
    </div>
  );
}

function SessionEventsState({
  session,
  loading,
  error,
  onBack,
  onRetryEvents,
}: {
  session: SessionRecord;
  loading: boolean;
  error: string | null;
  onBack: () => void;
  onRetryEvents: () => void;
}) {
  return (
    <div className="p-6">
      <button
        className="mb-4 text-sm text-stone-500 hover:text-stone-950"
        onClick={onBack}
        type="button"
      >
        Back to sessions
      </button>
      <div className="rounded-md border border-stone-200 bg-white p-6">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="truncate text-xl font-semibold text-stone-950">
            {session.title}
          </h1>
          <Badge>{session.id}</Badge>
        </div>
        {loading ? (
          <p className="mt-4 text-sm leading-6 text-stone-500">
            Loading the complete event list for this session. Firehose summaries
            are intentionally not shown here as complete session history.
          </p>
        ) : (
          <div className="mt-4 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            <div className="font-semibold">
              Could not load complete session events.
            </div>
            <p className="mt-2 break-words">{error}</p>
            <Button className="mt-4" onClick={onRetryEvents}>
              Retry
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

type SubmittedPreview = {
  prompt: string;
  result: MemoryRetrievalPreview;
};

function SessionContinuationPanel({
  session,
  availableAdapters,
  running,
  runError,
  onRunPrompt,
}: {
  session: SessionRecord;
  availableAdapters: AgentAdapter[];
  running: boolean;
  runError: string | null;
  onRunPrompt: (prompt: string, adapter: AgentAdapter) => Promise<void>;
}) {
  const options = runAdapterOptions(availableAdapters);
  const [prompt, setPrompt] = useState("");
  const [adapter, setAdapter] = useState<AgentAdapter>(
    options[0]?.value ?? "default",
  );
  const [preview, setPreview] = useState<SubmittedPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const requestIdRef = useRef(0);
  const promptRef = useRef("");
  const hasPrompt = prompt.trim().length > 0;

  useEffect(() => {
    if (options.some((option) => option.value === adapter)) return;
    setAdapter(options[0]?.value ?? "default");
  }, [adapter, options]);

  function handlePromptChange(nextPrompt: string) {
    setPrompt(nextPrompt);
    promptRef.current = nextPrompt;
    setPreviewError(null);

    const trimmedPrompt = nextPrompt.trim();
    if (preview && trimmedPrompt !== preview.prompt) {
      setPreview(null);
    }
  }

  async function runPreview() {
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt || previewLoading || running) return;

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setPreview(null);
    setPreviewError(null);
    setPreviewLoading(true);

    try {
      const result = await previewMemoryRetrieval({
        prompt: trimmedPrompt,
        limit: 5,
      });
      if (
        requestIdRef.current === requestId &&
        promptRef.current.trim() === trimmedPrompt
      ) {
        setPreview({ prompt: trimmedPrompt, result });
      }
    } catch (error: unknown) {
      if (
        requestIdRef.current === requestId &&
        promptRef.current.trim() === trimmedPrompt
      ) {
        setPreviewError(errorMessage(error));
      }
    } finally {
      if (requestIdRef.current === requestId) {
        setPreviewLoading(false);
      }
    }
  }

  async function submitRun() {
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt || running) return;

    try {
      await onRunPrompt(trimmedPrompt, adapter);
      setPrompt("");
      promptRef.current = "";
      setPreview(null);
      setPreviewError(null);
    } catch {
      // The parent renders runError with the adapter/API failure message.
    }
  }

  return (
    <section className="border-t border-stone-200 bg-white px-6 py-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(320px,460px)]">
        <form
          className="min-w-0"
          onSubmit={(event) => {
            event.preventDefault();
            void submitRun();
          }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-stone-950">
                Continue session
              </h2>
              <p className="mt-1 text-sm text-stone-500">
                Run the next prompt through this Signal Recycler session and
                keep the audit trail attached to{" "}
                <span className="font-mono text-stone-900">{session.id}</span>.
              </p>
            </div>
            <label className="min-w-44 text-xs font-semibold uppercase tracking-wide text-stone-500">
              Adapter
              <select
                className="mt-1 block h-9 w-full rounded-md border border-stone-300 bg-white px-2 text-sm normal-case tracking-normal text-stone-950 outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-100"
                disabled={running || previewLoading}
                onChange={(event) =>
                  setAdapter(event.target.value as AgentAdapter)
                }
                value={adapter}
              >
                {options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <textarea
            className="mt-3 min-h-24 w-full resize-y rounded-md border border-stone-300 p-3 text-sm text-stone-950 outline-none transition placeholder:text-stone-400 focus:border-amber-600 focus:ring-2 focus:ring-amber-100"
            disabled={running}
            onChange={(event) => handlePromptChange(event.target.value)}
            placeholder="Ask the agent to continue from this session..."
            value={prompt}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              disabled={!hasPrompt || previewLoading || running}
              onClick={() => void runPreview()}
              type="button"
            >
              <Search size={16} />
              {previewLoading ? "Previewing" : "Preview memory"}
            </Button>
            <Button
              disabled={!hasPrompt || running}
              type="submit"
              variant="primary"
            >
              {running ? "Running..." : "Run in this session"}
            </Button>
            <span className="text-xs text-stone-500">
              Preview covers implemented memory retrieval only; source chunks
              come with Phase 5 indexing.
            </span>
          </div>
          {runError ? (
            <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              {runError}
            </div>
          ) : null}
        </form>
        <MemoryPreviewPanel error={previewError} preview={preview} />
      </div>
    </section>
  );
}

function MemoryPreviewPanel({
  preview,
  error,
}: {
  preview: SubmittedPreview | null;
  error: string | null;
}) {
  if (error) {
    return (
      <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        {error}
      </div>
    );
  }

  if (!preview) {
    return (
      <div className="rounded-md border border-dashed border-stone-300 bg-stone-50 p-4 text-sm text-stone-500">
        No memory context preview yet. Preview before running when you want to
        inspect selected and skipped memories.
      </div>
    );
  }

  const rows = buildMemoryPreviewRows(preview.result);

  return (
    <div className="rounded-md border border-stone-200 bg-stone-50 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold text-stone-950">
            Memory context preview
          </h3>
          <p className="mt-1 max-w-md truncate text-xs text-stone-500">
            {preview.prompt}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {rows.metrics.map((metric) => (
            <Badge key={metric.label} tone={metric.tone}>
              {metric.label} {metric.value}
            </Badge>
          ))}
        </div>
      </div>
      <PreviewDecisionList label="Selected memory" rows={rows.selectedRows} />
      <PreviewDecisionList label="Skipped memory" rows={rows.skippedRows} />
    </div>
  );
}

function PreviewDecisionList({
  label,
  rows,
}: {
  label: string;
  rows: Array<
    | ReturnType<typeof buildMemoryPreviewRows>["selectedRows"][number]
    | ReturnType<typeof buildMemoryPreviewRows>["skippedRows"][number]
  >;
}) {
  if (rows.length === 0) {
    return (
      <div className="mt-3 rounded-md border border-stone-200 bg-white p-3 text-xs text-stone-500">
        {label}: none
      </div>
    );
  }

  return (
    <div className="mt-3 rounded-md border border-stone-200 bg-white p-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-stone-500">
        {label}
      </div>
      <div className="mt-2 space-y-2">
        {rows.map((row) => (
          <div
            className="min-w-0 text-xs leading-5 text-stone-600"
            key={`${label}-${row.id}`}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-mono font-semibold text-stone-900">
                {row.id}
              </span>
              {"rank" in row && row.rank ? (
                <Badge>rank {row.rank}</Badge>
              ) : null}
              {"score" in row ? <Badge>score {row.score}</Badge> : null}
              {"title" in row ? <Badge tone="blue">{row.title}</Badge> : null}
            </div>
            <div className="mt-1 break-words text-stone-600">
              {"detail" in row ? (
                <span className="font-mono text-stone-500">{row.detail}: </span>
              ) : null}
              {row.reason}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ContextEnvelopePreview({
  events,
  memories,
  onOpenContextChunk,
  onSelectEvent,
  onSelectMemory,
}: {
  events: TimelineEvent[];
  memories: MemoryRecord[];
  onOpenContextChunk: (chunkId: string) => void;
  onSelectEvent: (event: TimelineEvent) => void;
  onSelectMemory: (memoryId: string) => void;
}) {
  if (events.length === 0) {
    return (
      <PreviewEmpty
        body="Run a session with retrieval or compression to see selected memory, skipped memory, injection, and token decisions."
        title="No context envelope events"
      />
    );
  }

  const selectableMemoryIds = new Set(memories.map((memory) => memory.id));

  return (
    <div className="space-y-3">
      {events.map((event) => (
        <article
          className="rounded-md border border-stone-200 bg-white text-sm"
          key={event.id}
        >
          <button
            className="block w-full p-4 text-left hover:bg-stone-50"
            onClick={() => onSelectEvent(event)}
            type="button"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Badge tone="blue">{event.category.replaceAll("_", " ")}</Badge>
                <strong className="truncate text-stone-950">
                  {event.title}
                </strong>
              </div>
              <span className="font-mono text-xs text-stone-400">
                {formatDateTime(event.createdAt)}
              </span>
            </div>
            <p className="mt-2 text-stone-600">
              {event.body || "No event body recorded."}
            </p>
          </button>
          <div className="px-4 pb-4">
            <ContextMetadata
              event={event}
              selectableMemoryIds={selectableMemoryIds}
              onOpenContextChunk={onOpenContextChunk}
              onSelectMemory={onSelectMemory}
            />
          </div>
        </article>
      ))}
    </div>
  );
}

function ContextMetadata({
  event,
  selectableMemoryIds,
  onOpenContextChunk,
  onSelectMemory,
}: {
  event: TimelineEvent;
  selectableMemoryIds: Set<string>;
  onOpenContextChunk: (chunkId: string) => void;
  onSelectMemory: (memoryId: string) => void;
}) {
  if (event.category === "memory_retrieval") {
    const selected = metadataRecords(event.metadata["selected"]);
    const skipped = metadataRecords(event.metadata["skipped"]);
    const metrics = metadataRecord(event.metadata["metrics"]);

    return (
      <div className="mt-3 space-y-3">
        <div className="grid gap-3 lg:grid-cols-3">
          <MetadataBlock label="Selected" value={String(selected.length)} />
          <MetadataBlock label="Skipped" value={String(skipped.length)} />
          <MetadataBlock
            label="Limit"
            value={metadataScalar(metrics["limit"]) ?? "unknown"}
          />
        </div>
        <RetrievalDecisionList
          label="Selected memory"
          records={selected}
          selectableMemoryIds={selectableMemoryIds}
          onSelectMemory={onSelectMemory}
        />
        <RetrievalDecisionList
          label="Skipped memory"
          records={skipped}
          selectableMemoryIds={selectableMemoryIds}
          onSelectMemory={onSelectMemory}
        />
      </div>
    );
  }

  if (event.category === "context_retrieval") {
    const selected = metadataRecords(event.metadata["selected"]);
    const skipped = metadataRecords(event.metadata["skipped"]);
    const metrics = metadataRecord(event.metadata["metrics"]);

    return (
      <div className="mt-3 space-y-3">
        <div className="grid gap-3 lg:grid-cols-3">
          <MetadataBlock label="Selected" value={String(selected.length)} />
          <MetadataBlock label="Skipped" value={String(skipped.length)} />
          <MetadataBlock
            label="Limit"
            value={metadataScalar(metrics["limit"]) ?? "unknown"}
          />
        </div>
        <RetrievalDecisionList
          label="Selected context"
          records={selected}
          onOpenContextChunk={onOpenContextChunk}
        />
        <RetrievalDecisionList
          label="Skipped context"
          records={skipped}
          onOpenContextChunk={onOpenContextChunk}
        />
      </div>
    );
  }

  if (event.category === "memory_injection") {
    const memoryIds = metadataStrings(event.metadata["memoryIds"]);
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        {memoryIds.length === 0 ? (
          <span className="text-xs text-stone-500">
            No memory IDs recorded.
          </span>
        ) : (
          memoryIds.map((id) => (
            <MemoryIdButton
              key={id}
              memoryId={id}
              selectable={selectableMemoryIds.has(id)}
              onSelectMemory={onSelectMemory}
            />
          ))
        )}
      </div>
    );
  }

  if (event.category === "context_injection") {
    const chunkIds = metadataStrings(event.metadata["contextChunkIds"]);
    const sources = metadataRecords(event.metadata["sources"]);
    return (
      <div className="mt-3 space-y-3">
        <div className="flex flex-wrap gap-2">
          {chunkIds.length === 0 ? (
            <span className="text-xs text-stone-500">
              No context chunk IDs recorded.
            </span>
          ) : (
            chunkIds.map((id) => <Badge key={id}>{id}</Badge>)
          )}
        </div>
        <RetrievalDecisionList
          label="Injected source"
          records={sources}
          onOpenContextChunk={onOpenContextChunk}
        />
      </div>
    );
  }

  if (event.category === "compression_result") {
    return (
      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        <MetadataBlock
          label="Tokens removed"
          value={metadataScalar(event.metadata["tokensRemoved"]) ?? "unknown"}
        />
        <MetadataBlock
          label="Project"
          value={metadataScalar(event.metadata["projectId"]) ?? "unknown"}
        />
        <MetadataBlock
          label="Phase"
          value={metadataScalar(event.metadata["phase"]) ?? "not recorded"}
        />
      </div>
    );
  }

  return null;
}

function CandidateList({
  groups,
  memories,
  onSelectEvent,
  onSelectMemory,
}: {
  groups: CandidateEventGroup[];
  memories: MemoryRecord[];
  onSelectEvent: (event: TimelineEvent) => void;
  onSelectMemory: (memoryId: string) => void;
}) {
  if (groups.length === 0) {
    return (
      <PreviewEmpty
        body="Post-run distillation has not produced pending or auto-approved memory for this session."
        title="No memory candidates"
      />
    );
  }

  return (
    <div className="space-y-3">
      {groups.map((group) => {
        const event = group.primaryEvent;
        const latestEvent = group.events.at(-1) ?? event;
        const memory = group.ruleId
          ? memories.find((item) => item.id === group.ruleId)
          : null;

        return (
          <article
            className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm"
            key={group.id}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {group.events.map((item) => (
                  <Badge
                    key={item.id}
                    tone={
                      item.category === "rule_auto_approved" ? "green" : "amber"
                    }
                  >
                    {item.category.replaceAll("_", " ")}
                  </Badge>
                ))}
                {memory ? (
                  <Badge
                    tone={memory.status === "approved" ? "green" : "amber"}
                  >
                    {memory.status}
                  </Badge>
                ) : null}
              </div>
              <span className="font-mono text-xs text-amber-900/70">
                {formatDateTime(latestEvent.createdAt)}
              </span>
            </div>
            <p className="mt-3 whitespace-pre-wrap break-words font-medium leading-6 text-stone-950">
              {event.body}
            </p>
            <p className="mt-2 text-stone-700">
              {metadataScalar(event.metadata["reason"]) ??
                "No candidate reason recorded."}
            </p>
            {group.events.length > 1 ? (
              <p className="mt-2 text-xs text-amber-900/70">
                Grouped {group.events.length} candidate lifecycle events for one
                durable rule.
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => onSelectEvent(event)} variant="secondary">
                Inspect event
              </Button>
              {memory ? (
                <Button
                  onClick={() => onSelectMemory(memory.id)}
                  variant="secondary"
                >
                  Inspect memory
                </Button>
              ) : (
                <Button
                  disabled
                  title="No durable memory record is loaded for this candidate."
                >
                  Memory unavailable
                </Button>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function CompareResultPanel({ result }: { result: SessionCompareResult }) {
  return (
    <div className="space-y-4">
      <div className="rounded-md border border-stone-200 bg-white p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold text-stone-950">Compare execution</h2>
            <p className="mt-1 max-w-3xl break-words text-stone-500">
              {result.prompt}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge tone={result.summary.responsesDiffer ? "amber" : "green"}>
              {result.summary.responsesDiffer
                ? "responses differ"
                : "same response"}
            </Badge>
            <Badge>{result.adapter}</Badge>
          </div>
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <CompareRunCard
          candidateCount={result.withMemory.result.candidateRules.length}
          fileChangeArtifacts={result.withMemory.result.fileChangeArtifacts}
          finalResponse={result.withMemory.result.finalResponse}
          itemCount={result.summary.withMemoryItems}
          label="With memory"
          sessionId={result.withMemory.session.id}
          tone="green"
        />
        <CompareRunCard
          candidateCount={result.withoutMemory.result.candidateRules.length}
          fileChangeArtifacts={result.withoutMemory.result.fileChangeArtifacts}
          finalResponse={result.withoutMemory.result.finalResponse}
          itemCount={result.summary.withoutMemoryItems}
          label="Without memory"
          sessionId={result.withoutMemory.session.id}
          tone="amber"
        />
      </div>
    </div>
  );
}

function CompareRunCard({
  label,
  sessionId,
  finalResponse,
  fileChangeArtifacts,
  itemCount,
  candidateCount,
  tone,
}: {
  label: string;
  sessionId: string;
  finalResponse: string;
  fileChangeArtifacts: FileChangeArtifact[] | undefined;
  itemCount: number;
  candidateCount: number;
  tone: BadgeTone;
}) {
  return (
    <article className="rounded-md border border-stone-200 bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge tone={tone}>{label}</Badge>
          <span className="truncate font-mono text-xs text-stone-500">
            {sessionId}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge>{itemCount} items</Badge>
          <Badge>{candidateCount} candidates</Badge>
        </div>
      </div>
      <p className="mt-3 whitespace-pre-wrap break-words leading-6 text-stone-700">
        {finalResponse || "No final response recorded."}
      </p>
      <FileChangeArtifactList artifacts={fileChangeArtifacts} />
    </article>
  );
}

function FileChangeArtifactList({
  artifacts = [],
}: {
  artifacts: FileChangeArtifact[] | undefined;
}) {
  const files = artifacts.flatMap((artifact) => artifact.files);
  if (files.length === 0) {
    return (
      <div className="mt-4 rounded-md border border-dashed border-stone-300 bg-stone-50 p-3 text-xs text-stone-500">
        No durable file-change artifacts recorded for this run.
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap gap-2">
        <Badge tone="blue">{files.length} changed files</Badge>
        <Badge>
          {files.reduce((sum, file) => sum + file.hunks.length, 0)} hunks
        </Badge>
      </div>
      {files.map((file, index) => (
        <FileChangeCard key={`${file.path}-${index}`} file={file} />
      ))}
    </div>
  );
}

function FileChangeCard({ file }: { file: FileChangeArtifactFile }) {
  return (
    <div className="overflow-hidden rounded-md border border-stone-200 bg-stone-50">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 bg-white px-3 py-2">
        <div className="min-w-0">
          <div className="truncate font-mono text-xs font-semibold text-stone-800">
            {file.path}
          </div>
          {file.statusMessage ? (
            <div className="mt-1 text-xs text-stone-500">
              {file.statusMessage}
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone={file.captureStatus === "captured" ? "green" : "amber"}>
            {file.captureStatus}
          </Badge>
          <Badge>{file.changeKind}</Badge>
        </div>
      </div>
      {file.hunks.length === 0 ? (
        <div className="px-3 py-3 text-xs text-stone-500">
          No hunk data available.
        </div>
      ) : (
        <div className="max-h-96 overflow-auto">
          {file.hunks.map((hunk, index) => (
            <div
              key={index}
              className="border-b border-stone-200 last:border-b-0"
            >
              <div className="bg-stone-100 px-3 py-1 font-mono text-[11px] text-stone-500">
                @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},
                {hunk.newLines} @@
                {hunk.heading ? ` ${hunk.heading}` : ""}
              </div>
              <div className="font-mono text-[11px] leading-5">
                {hunk.lines.map((line, lineIndex) => (
                  <DiffLine key={lineIndex} line={line} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DiffLine({ line }: { line: FileChangeLine }) {
  const prefix = line.kind === "add" ? "+" : line.kind === "delete" ? "-" : " ";
  const tone =
    line.kind === "add"
      ? "bg-emerald-50 text-emerald-900"
      : line.kind === "delete"
        ? "bg-rose-50 text-rose-900"
        : "bg-white text-stone-700";
  return (
    <div
      className={`grid grid-cols-[3.5rem_3.5rem_1rem_minmax(0,1fr)] gap-2 px-3 ${tone}`}
    >
      <span className="select-none text-right text-stone-400">
        {line.oldLine ?? ""}
      </span>
      <span className="select-none text-right text-stone-400">
        {line.newLine ?? ""}
      </span>
      <span className="select-none">{prefix}</span>
      <span className="whitespace-pre-wrap break-words">
        {line.content || " "}
      </span>
    </div>
  );
}

function PreviewEmpty({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-md border border-dashed border-stone-300 bg-white p-8">
      <h2 className="font-semibold text-stone-950">{title}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-stone-500">{body}</p>
    </div>
  );
}

function compareButtonTitle(
  artifact: SessionExecutionArtifact | null,
  canCompare: boolean,
): string {
  if (canCompare)
    return "Run this prompt with and without Signal Recycler memory.";
  if (!artifact) return "Compare requires a recorded user prompt.";
  return "Compare requires a mock or Codex CLI owned-session adapter.";
}

function MetadataBlock({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-stone-200 bg-stone-50 p-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-stone-500">
        {label}
      </div>
      <div className="mt-1 truncate font-mono text-sm text-stone-900">
        {value}
      </div>
    </div>
  );
}

function RetrievalDecisionList({
  label,
  records,
  selectableMemoryIds,
  onOpenContextChunk,
  onSelectMemory,
}: {
  label: string;
  records: Array<Record<string, unknown>>;
  selectableMemoryIds?: Set<string>;
  onOpenContextChunk?: (chunkId: string) => void;
  onSelectMemory?: (memoryId: string) => void;
}) {
  if (records.length === 0) return null;

  return (
    <div className="rounded-md border border-stone-200 bg-stone-50 p-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-stone-500">
        {label}
      </div>
      <div className="mt-2 space-y-2">
        {records.map((record, index) => (
          <div
            className="min-w-0 text-xs leading-5 text-stone-600"
            key={`${label}-${index}`}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {(() => {
                const contextChunkId =
                  metadataScalar(record["chunkId"]) ??
                  metadataScalar(record["id"]);
                const memoryId = metadataScalar(record["memoryId"]);
                if (memoryId) {
                  return (
                    <MemoryIdButton
                      memoryId={memoryId}
                      selectable={Boolean(
                        selectableMemoryIds?.has(memoryId) && onSelectMemory,
                      )}
                      onSelectMemory={onSelectMemory ?? (() => undefined)}
                    />
                  );
                }
                return contextChunkId && onOpenContextChunk ? (
                  <button
                    className="font-mono font-semibold text-amber-700 underline decoration-amber-300 underline-offset-2 hover:text-amber-900"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenContextChunk(contextChunkId);
                    }}
                    type="button"
                  >
                    {contextChunkId}
                  </button>
                ) : (
                  <span className="font-mono font-semibold text-stone-900">
                    {contextChunkId ?? "unknown"}
                  </span>
                );
              })()}
              {metadataScalar(record["rank"]) ? (
                <Badge>rank {metadataScalar(record["rank"])}</Badge>
              ) : null}
              {metadataScalar(record["score"]) ? (
                <Badge>score {metadataScalar(record["score"])}</Badge>
              ) : null}
              {metadataScalar(record["reason"]) ? (
                <Badge tone="amber">{metadataScalar(record["reason"])}</Badge>
              ) : null}
            </div>
            {metadataScalar(record["category"]) ||
            metadataScalar(record["memoryType"]) ? (
              <div className="mt-1 font-mono text-stone-500">
                {[
                  metadataScalar(record["category"]),
                  metadataScalar(record["memoryType"]),
                ]
                  .filter(Boolean)
                  .join(" / ")}
              </div>
            ) : null}
            {metadataScalar(record["path"]) ? (
              <div className="mt-1 font-mono text-stone-500">
                {metadataScalar(record["sourceType"])
                  ? `${metadataScalar(record["sourceType"])} / `
                  : null}
                {metadataScalar(record["path"])}
                {metadataScalar(record["lineStart"])
                  ? `:${metadataScalar(record["lineStart"])}`
                  : null}
                {metadataScalar(record["lineEnd"])
                  ? `-${metadataScalar(record["lineEnd"])}`
                  : null}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function MemoryIdButton({
  memoryId,
  selectable,
  onSelectMemory,
}: {
  memoryId: string;
  selectable: boolean;
  onSelectMemory: (memoryId: string) => void;
}) {
  if (!selectable) return <Badge>{memoryId}</Badge>;

  return (
    <button
      className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-xs font-semibold text-amber-800 hover:border-amber-300 hover:bg-amber-100"
      onClick={(event) => {
        event.stopPropagation();
        onSelectMemory(memoryId);
      }}
      type="button"
    >
      {memoryId}
    </button>
  );
}

function statusTone(
  status: NonNullable<ReturnType<typeof summarizeSession>>["status"],
): BadgeTone {
  if (status === "failed") return "red";
  if (status === "needs_review") return "amber";
  if (status === "running") return "blue";
  return "green";
}

function sdkLifecycleLabel(
  lifecycle: ReturnType<typeof summarizeSdkSession>["lifecycle"],
): string {
  if (lifecycle === "new_thread") return "new thread";
  if (lifecycle === "resumed_thread") return "resumed thread";
  return "not recorded";
}

function metadataRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function metadataRecords(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value
        .map(metadataRecord)
        .filter((record) => Object.keys(record).length > 0)
    : [];
}

function metadataStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function metadataScalar(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  return null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

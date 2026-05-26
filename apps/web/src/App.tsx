import { useEffect, useMemo, useState } from "react";
import type { AgentAdapter, SessionRecord, TimelineEvent } from "@signal-recycler/shared";
import { compareSession, createSession, listEvents, openSessionEventStream, replaySession, runSession } from "./api";
import { AppShell } from "./components/AppShell";
import { Button } from "./components/Button";
import { useDashboardData } from "./hooks/useDashboardData";
import { dashboardApiError } from "./lib/apiErrorPresenters";
import { parseAppLocation, pathForRoute } from "./lib/routes";
import {
  isSessionDetailRunActive,
  sessionDetailPollInterval,
  sessionDetailSyncMode
} from "./lib/sessionDetailPolling";
import { runAdapterOptions } from "./lib/sessionRunPresenters";
import { buildDashboardMetrics } from "./lib/sessionPresenters";
import type { AppRoute } from "./types";
import { DashboardView } from "./views/DashboardView";
import { ContextIndexView } from "./views/ContextIndexView";
import { EvalsView } from "./views/EvalsView";
import { MemoryView } from "./views/MemoryView";
import { SessionDetailView } from "./views/SessionDetailView";
import { SessionsView } from "./views/SessionsView";

export function App() {
  const data = useDashboardData();
  const initialLocation = parseAppLocation(`${window.location.pathname}${window.location.search}`);
  const [route, setRoute] = useState<AppRoute>(initialLocation.route);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(initialLocation.sessionId);
  const [selectedContextChunkId, setSelectedContextChunkId] = useState<string | null>(
    initialLocation.contextChunkId ?? null
  );
  const [optimisticSession, setOptimisticSession] = useState<SessionRecord | null>(null);
  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [newSessionRunning, setNewSessionRunning] = useState(false);
  const [sessionDetailEvents, setSessionDetailEvents] = useState<TimelineEvent[]>([]);
  const [sessionDetailLoading, setSessionDetailLoading] = useState(false);
  const [sessionDetailError, setSessionDetailError] = useState<string | null>(null);
  const [sessionDetailLoadedSessionId, setSessionDetailLoadedSessionId] = useState<string | null>(null);
  const [sessionDetailReloadKey, setSessionDetailReloadKey] = useState(0);
  const [sessionDetailStreamFailed, setSessionDetailStreamFailed] = useState(false);
  const [sessionRunRunning, setSessionRunRunning] = useState(false);
  const [sessionRunSessionId, setSessionRunSessionId] = useState<string | null>(null);
  const [sessionRunError, setSessionRunError] = useState<string | null>(null);
  const [sessionRunErrorSessionId, setSessionRunErrorSessionId] = useState<string | null>(null);

  const metrics = useMemo(
    () =>
      buildDashboardMetrics({
        sessions: data.sessions,
        events: data.events,
        eventsBySession: data.eventsBySession,
        memories: data.memories
      }),
    [data.events, data.eventsBySession, data.memories, data.sessions]
  );

  const counts = useMemo(
    () => ({
      dashboard: data.events.length,
      sessions: data.sessions.length,
      memory: data.memories.length,
      context: metrics.recentContextEvents
    }),
    [data.events.length, data.memories.length, data.sessions.length, metrics.recentContextEvents]
  );

  async function handleNewSession(prompt: string, adapter: AgentAdapter) {
    const title = prompt.trim().slice(0, 80) || undefined;
    setNewSessionRunning(true);
    data.setError(null);

    try {
      const session = await createSession(title);
      setOptimisticSession(session);
      setSelectedSessionId(session.id);
      navigate("session", session.id);
      setNewSessionOpen(false);

      try {
        await runSession(session.id, prompt, adapter);
      } finally {
        await data.refresh();
        setSessionDetailReloadKey((key) => key + 1);
      }
    } catch (newSessionError: unknown) {
      data.setError(dashboardApiError(newSessionError));
    } finally {
      setNewSessionRunning(false);
    }
  }

  async function handleContinueSession(prompt: string, adapter: AgentAdapter) {
    if (!selectedSessionIdForDetail) throw new Error("No selected session is available to continue.");

    const sessionId = selectedSessionIdForDetail;
    setSessionRunRunning(true);
    setSessionRunSessionId(sessionId);
    setSessionRunError(null);
    setSessionRunErrorSessionId(null);
    data.setError(null);

    try {
      await runSession(sessionId, prompt, adapter);
      await data.refresh();
      setSessionDetailReloadKey((key) => key + 1);
    } catch (continueError: unknown) {
      const message = errorMessage(continueError);
      setSessionRunError(message);
      setSessionRunErrorSessionId(sessionId);
      throw new Error(message);
    } finally {
      setSessionRunRunning(false);
      setSessionRunSessionId(null);
    }
  }

  async function handleReplaySession() {
    if (!selectedSessionIdForDetail) throw new Error("No selected session is available to replay.");

    const result = await replaySession(selectedSessionIdForDetail);
    await data.refresh();
    setSelectedSessionId(result.replaySession.id);
    navigate("session", result.replaySession.id);
    setSessionDetailReloadKey((key) => key + 1);
    return result;
  }

  async function handleCompareSession() {
    if (!selectedSessionIdForDetail) throw new Error("No selected session is available to compare.");

    const result = await compareSession(selectedSessionIdForDetail);
    await data.refresh();
    setSessionDetailReloadKey((key) => key + 1);
    return result;
  }

  function handleRouteChange(nextRoute: AppRoute) {
    navigate(nextRoute, nextRoute === "session" ? selectedSessionId : null);
  }

  function navigate(nextRoute: AppRoute, sessionId?: string | null, contextChunkId?: string | null) {
    const nextPath = pathForRoute(nextRoute, sessionId, contextChunkId);
    if (`${window.location.pathname}${window.location.search}` !== nextPath) {
      window.history.pushState(null, "", nextPath);
    }
    setRoute(nextRoute);
    if (nextRoute === "context") setSelectedContextChunkId(contextChunkId ?? null);
  }

  const selectedSession =
    data.sessions.find((session) => session.id === selectedSessionId) ??
    (optimisticSession?.id === selectedSessionId ? optimisticSession : null) ??
    (selectedSessionId ? null : (data.sessions[0] ?? null)) ??
    null;
  const selectedSessionIdForDetail = route === "session" ? (selectedSession?.id ?? null) : null;
  const sessionDetailRunActive = isSessionDetailRunActive({
    selectedSessionId: selectedSessionIdForDetail,
    continuedSessionRunning: sessionRunRunning,
    continuedSessionId: sessionRunSessionId,
    newSessionRunning,
    optimisticSessionId: optimisticSession?.id ?? null
  });
  const sessionDetailPollMs = sessionDetailPollInterval({
    hasSelectedSession: Boolean(selectedSessionIdForDetail),
    runActive: sessionDetailRunActive
  });
  const sessionDetailSync = sessionDetailSyncMode({
    hasSelectedSession: Boolean(selectedSessionIdForDetail),
    eventSourceAvailable: typeof EventSource !== "undefined",
    streamFailed: sessionDetailStreamFailed
  });
  const sessionDetailPollMsForEffect = sessionDetailSync === "poll" ? sessionDetailPollMs : null;
  const sessionDetailRunError =
    sessionRunErrorSessionId === selectedSessionIdForDetail ? sessionRunError : null;
  useEffect(() => {
    if (!selectedSessionIdForDetail) {
      setSessionDetailEvents([]);
      setSessionDetailError(null);
      setSessionDetailLoadedSessionId(null);
      setSessionDetailLoading(false);
      return;
    }

    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let eventSource: EventSource | null = null;
    let streamFlushTimeout: ReturnType<typeof setTimeout> | undefined;
    const pendingStreamEvents: TimelineEvent[] = [];
    const sessionId = selectedSessionIdForDetail;
    let initialFetchSettled = sessionDetailLoadedSessionId === sessionId;
    let hasLoadedSelectedSession = sessionDetailLoadedSessionId === sessionId;
    setSessionDetailError(null);

    async function loadEvents(): Promise<TimelineEvent[] | null> {
      if (!initialFetchSettled) setSessionDetailLoading(true);
      try {
        const events = await listEvents(sessionId);
        if (cancelled) return null;
        setSessionDetailEvents(events);
        setSessionDetailError(null);
        setSessionDetailLoadedSessionId(sessionId);
        initialFetchSettled = true;
        hasLoadedSelectedSession = true;
        return events;
      } catch (error: unknown) {
        if (!cancelled) {
          initialFetchSettled = true;
          if (!hasLoadedSelectedSession) setSessionDetailError(errorMessage(error));
        }
      } finally {
        if (!cancelled) setSessionDetailLoading(false);
      }
      return null;
    }

    async function pollEvents() {
      await loadEvents();
      if (!cancelled && sessionDetailPollMsForEffect !== null) {
        timeout = setTimeout(() => {
          void pollEvents();
        }, sessionDetailPollMsForEffect);
      }
    }

    function flushStreamEvents() {
      streamFlushTimeout = undefined;
      if (cancelled || pendingStreamEvents.length === 0) return;
      const events = pendingStreamEvents.splice(0, pendingStreamEvents.length);
      setSessionDetailEvents((currentEvents) => upsertTimelineEvents(currentEvents, events));
    }

    if (sessionDetailSync === "stream") {
      void (async () => {
        const loadedEvents = await loadEvents();
        if (cancelled) return;
        const lastEventId = loadedEvents?.at(-1)?.id ?? null;
        eventSource = openSessionEventStream(sessionId, lastEventId);
        if (!eventSource) {
          setSessionDetailStreamFailed(true);
          return;
        }
        eventSource.onmessage = (message) => {
          if (cancelled) return;
          const event = JSON.parse(message.data) as TimelineEvent;
          pendingStreamEvents.push(event);
          streamFlushTimeout ??= setTimeout(flushStreamEvents, 0);
          setSessionDetailError(null);
          setSessionDetailLoadedSessionId(sessionId);
          initialFetchSettled = true;
          hasLoadedSelectedSession = true;
          setSessionDetailLoading(false);
        };
        eventSource.onerror = () => {
          if (cancelled) return;
          if (eventSource?.readyState === EventSource.CLOSED) {
            eventSource.close();
            setSessionDetailStreamFailed(true);
          }
        };
      })();
    } else if (sessionDetailSync === "poll") {
      void pollEvents();
    }

    return () => {
      cancelled = true;
      if (timeout) clearTimeout(timeout);
      if (streamFlushTimeout) clearTimeout(streamFlushTimeout);
      eventSource?.close();
    };
  }, [selectedSessionIdForDetail, sessionDetailPollMsForEffect, sessionDetailReloadKey, sessionDetailSync]);

  useEffect(() => {
    setSessionDetailEvents([]);
    setSessionDetailError(null);
    setSessionDetailLoadedSessionId(null);
    setSessionDetailStreamFailed(false);
    setSessionDetailLoading(Boolean(selectedSessionIdForDetail));
  }, [selectedSessionIdForDetail]);

  useEffect(() => {
    function handlePopState() {
      const nextLocation = parseAppLocation(`${window.location.pathname}${window.location.search}`);
      setRoute(nextLocation.route);
      if (nextLocation.sessionId) setSelectedSessionId(nextLocation.sessionId);
      setSelectedContextChunkId(nextLocation.contextChunkId ?? null);
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  return (
    <AppShell
      config={data.config}
      route={route}
      counts={counts}
      onRouteChange={handleRouteChange}
      onNewSession={() => {
        if (!newSessionRunning) setNewSessionOpen(true);
      }}
    >
      <section className={route === "session" || route === "memory" ? "" : "p-6"}>
        {data.error ? (
          <ErrorBanner
            debugDetail={data.error.debugDetail}
            message={data.error.message}
            onDismiss={() => data.setError(null)}
          />
        ) : null}
        {data.loading ? (
          <div className="rounded-md border border-stone-200 bg-white p-4 text-sm text-stone-500">
            Loading Signal Recycler data...
          </div>
        ) : (
          <>
            {route === "dashboard" ? (
              <DashboardView
                events={data.events}
                eventsBySession={data.eventsBySession}
                memories={data.memories}
                onOpenMemory={() => navigate("memory")}
                onOpenSession={(sessionId) => {
                  setSelectedSessionId(sessionId);
                  navigate("session", sessionId);
                }}
                sessions={data.sessions}
              />
            ) : null}
            {route === "sessions" ? (
              <SessionsView
                eventsBySession={data.eventsBySession}
                memories={data.memories}
                onOpenSession={(sessionId) => {
                  setSelectedSessionId(sessionId);
                  navigate("session", sessionId);
                }}
                sessions={data.sessions}
              />
            ) : null}
            {route === "session" ? (
              <SessionDetailView
                availableAdapters={data.config?.availableAdapters ?? ["default"]}
                defaultAdapter={data.config?.defaultAdapter ?? "codex_sdk"}
                events={sessionDetailEvents}
                eventsError={sessionDetailError}
                eventsLoading={sessionDetailLoading}
                memories={data.memories}
                onBack={() => navigate("sessions")}
                onCompareSession={handleCompareSession}
                onRunPrompt={handleContinueSession}
                onReplaySession={handleReplaySession}
                onRetryEvents={() => {
                  setSessionDetailStreamFailed(false);
                  setSessionDetailReloadKey((key) => key + 1);
                }}
                onOpenContextChunk={(chunkId) => navigate("context", null, chunkId)}
                runError={sessionDetailRunError}
                runRunning={sessionDetailRunActive}
                session={selectedSession}
              />
            ) : null}
            {route === "memory" ? <MemoryView memories={data.memories} onChanged={data.refresh} /> : null}
            {route === "context" ? <ContextIndexView selectedChunkId={selectedContextChunkId} /> : null}
            {route === "evals" ? <EvalsView /> : null}
            {route !== "dashboard" &&
            route !== "sessions" &&
            route !== "session" &&
            route !== "memory" &&
            route !== "context" &&
            route !== "evals" ? (
              <RoutePlaceholder route={route} selectedSession={selectedSession} />
            ) : null}
          </>
        )}
      </section>
      {newSessionOpen ? (
        <NewSessionModal
          availableAdapters={data.config?.availableAdapters ?? ["default"]}
          running={newSessionRunning}
          onCancel={() => setNewSessionOpen(false)}
          onSubmit={(prompt, adapter) => {
            void handleNewSession(prompt, adapter);
          }}
        />
      ) : null}
    </AppShell>
  );
}

function upsertTimelineEvents(events: TimelineEvent[], nextEvents: TimelineEvent[]): TimelineEvent[] {
  if (nextEvents.length === 0) return events;
  const eventIndexes = new Map(events.map((event, index) => [event.id, index]));
  const mergedEvents = [...events];

  for (const nextEvent of nextEvents) {
    const existingIndex = eventIndexes.get(nextEvent.id);
    if (existingIndex !== undefined) {
      mergedEvents[existingIndex] = nextEvent;
    } else {
      eventIndexes.set(nextEvent.id, mergedEvents.length);
      mergedEvents.push(nextEvent);
    }
  }

  return mergedEvents;
}

export function ErrorBanner({
  message,
  debugDetail,
  onDismiss
}: {
  message: string;
  debugDetail?: string | null;
  onDismiss: () => void;
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      <div className="min-w-0 flex-1">
        <span className="break-words">{message}</span>
        {debugDetail ? (
          <details className="mt-2 text-xs text-red-900">
            <summary className="cursor-pointer font-semibold text-red-800">Show debug detail</summary>
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-red-200 bg-white/70 p-2 font-mono text-[11px] leading-5 text-red-950">
              {debugDetail}
            </pre>
          </details>
        ) : null}
      </div>
      <button className="font-semibold" onClick={onDismiss} type="button">
        Dismiss
      </button>
    </div>
  );
}

function RoutePlaceholder({
  route,
  selectedSession
}: {
  route: AppRoute;
  selectedSession: SessionRecord | null;
}) {
  if (
    route === "dashboard" ||
    route === "sessions" ||
    route === "session" ||
    route === "memory" ||
    route === "context" ||
    route === "evals"
  ) {
    return null;
  }

  const copy: Record<
    Exclude<AppRoute, "dashboard" | "sessions" | "session" | "memory" | "context" | "evals">,
    { title: string; body: string }
  > = {
    sync: {
      title: "Sync placeholder",
      body: "Signal Recycler remains local-first here. Cloud sync is out of scope for this phase task."
    },
    settings: {
      title: "Settings placeholder",
      body: "Runtime configuration is read from the API. Editable settings are not implemented in this task."
    }
  };
  const content = copy[route];

  return (
    <PlaceholderFrame title={content.title}>
      <p>{content.body}</p>
      {selectedSession ? (
        <p className="mt-3 font-mono text-xs text-stone-400">Current session selection: {selectedSession.id}</p>
      ) : null}
    </PlaceholderFrame>
  );
}

function PlaceholderFrame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-stone-300 bg-white p-6 text-sm leading-6 text-stone-600">
      <h2 className="text-base font-semibold text-stone-950">{title}</h2>
      <div className="mt-2">{children}</div>
    </div>
  );
}

function NewSessionModal({
  availableAdapters,
  running,
  onCancel,
  onSubmit
}: {
  availableAdapters: AgentAdapter[];
  running: boolean;
  onCancel: () => void;
  onSubmit: (prompt: string, adapter: AgentAdapter) => void;
}) {
  const options = runAdapterOptions(availableAdapters);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/20 p-4">
      <form
        className="w-full max-w-xl rounded-lg border border-stone-200 bg-white p-4 shadow-xl"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const prompt = String(form.get("prompt") ?? "").trim();
          const adapter = String(form.get("adapter") ?? "default") as AgentAdapter;
          if (!prompt) return;
          onSubmit(prompt, adapter);
        }}
      >
        <h2 className="text-lg font-semibold text-stone-950">New session</h2>
        <p className="mt-1 text-sm text-stone-500">
          Create a Signal Recycler-owned session and run it with the selected adapter.
        </p>
        <label className="mt-4 block text-sm font-medium text-stone-700" htmlFor="new-session-prompt">
          Prompt
        </label>
        <textarea
          className="mt-2 min-h-32 w-full resize-y rounded-md border border-stone-300 p-3 text-sm outline-none focus:border-stone-500"
          disabled={running}
          id="new-session-prompt"
          name="prompt"
          placeholder="What should the agent do?"
          required
        />
        <label className="mt-3 block text-sm font-medium text-stone-700" htmlFor="new-session-adapter">
          Adapter
        </label>
        <select
          className="mt-2 w-full rounded-md border border-stone-300 p-2 text-sm outline-none focus:border-stone-500"
          defaultValue="default"
          disabled={running}
          id="new-session-adapter"
          name="adapter"
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={onCancel} type="button">
            Cancel
          </Button>
          <Button disabled={running} type="submit" variant="primary">
            {running ? "Running..." : "Run session"}
          </Button>
        </div>
      </form>
    </div>
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

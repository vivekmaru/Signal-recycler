import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { createCodexRunner } from "./codexRunner.js";
import { renderPlaybookBlock } from "./playbook.js";
import { createAgentAdapterRegistry } from "./services/agentAdapters.js";
import { scanContextIndex } from "./services/contextIndexScanner.js";
import { createContextIndexStore } from "./services/contextIndexStore.js";
import { createCodexSdkAdapter } from "./services/codexSdkAdapter.js";
import { recordMemoryInjection } from "./services/memoryInjection.js";
import { createStore } from "./store.js";

const TEST_APP_OPTIONS = {
  projectId: "test-project",
  workingDirectory: "/tmp/test-project",
} as const;
const fixtureContextRepoPath = resolve(
  process.cwd(),
  "../../fixtures/context-index-repo",
);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("api", () => {
  it("creates a tracked session", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Judge demo" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      title: "Judge demo",
      projectId: TEST_APP_OPTIONS.projectId,
    });
  });

  it("includes security headers on responses", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: { run: async () => ({ finalResponse: "ok", items: [] }) },
    });
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["strict-transport-security"]).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });

  it("returns smoke database metadata in config", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      databasePath: "/tmp/signal-recycler-smoke.sqlite",
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({ method: "GET", url: "/api/config" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      availableAdapters: ["default", "mock", "codex_sdk"],
      database: {
        basename: "signal-recycler-smoke.sqlite",
        isSmoke: true,
      },
    });
  });

  it("advertises the resolved default adapter in config", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "mock",
      }),
    });

    const response = await app.inject({ method: "GET", url: "/api/config" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      availableAdapters: ["default", "mock"],
      defaultAdapter: "mock",
    });
  });

  it("restricts CORS to normalized dashboard origins", async () => {
    vi.stubEnv("SIGNAL_RECYCLER_DASHBOARD_URL", "http://localhost:5173/");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const configuredOrigin = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "http://localhost:5173" },
    });
    const defaultDevOrigin = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "http://127.0.0.1:5173" },
    });
    const disallowedOrigin = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "https://evil.example" },
    });

    expect(configuredOrigin.headers["access-control-allow-origin"]).toBe(
      "http://localhost:5173",
    );
    expect(defaultDevOrigin.headers["access-control-allow-origin"]).toBe(
      "http://127.0.0.1:5173",
    );
    expect(
      disallowedOrigin.headers["access-control-allow-origin"],
    ).toBeUndefined();
  });

  it("reports context index readiness in config when FTS is available", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
      contextIndexDbPath: ":memory:",
    });

    const response = await app.inject({ method: "GET", url: "/api/config" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      contextIndex: {
        available: true,
        status: "available",
        error: null,
      },
    });
  });

  it("reports context index readiness errors in config when FTS is unavailable", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
      contextIndexStoreFactory: () => {
        throw new Error("FTS5 extension is unavailable");
      },
    });

    const response = await app.inject({ method: "GET", url: "/api/config" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      contextIndex: {
        available: false,
        status: "unavailable",
        error: {
          message: "FTS5 extension is unavailable",
        },
      },
    });
  });

  it("returns the latest local eval report summary", async () => {
    const evalReportDir = mkdtempSync(
      join(tmpdir(), "signal-recycler-eval-report-"),
    );
    writeFileSync(
      join(evalReportDir, "latest.json"),
      JSON.stringify({
        generatedAt: "2026-05-20T01:02:03.000Z",
        mode: "local",
        status: "pass",
        metrics: [
          { name: "context_index_recall_at_5", value: 1, unit: "ratio" },
        ],
        suites: [
          {
            id: "context-index",
            title: "Context Index Retrieval",
            status: "pass",
            metrics: [
              { name: "context_index_precision_at_5", value: 1, unit: "ratio" },
            ],
            cases: [
              {
                id: "context-index.auth-middleware-source",
                title: "Auth middleware source is retrieved",
                status: "pass",
                summary: "recall@5=1, precision@5=1",
                details: { selectedPaths: ["apps/web/src/middleware.ts"] },
              },
            ],
          },
        ],
      }),
      "utf8",
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      evalReportDir,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/evals/report",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      available: true,
      generatedAt: "2026-05-20T01:02:03.000Z",
      mode: "local",
      status: "pass",
      reportPath: join(evalReportDir, "latest.json"),
      markdownPath: join(evalReportDir, "latest.md"),
      metrics: [{ name: "context_index_recall_at_5", value: 1, unit: "ratio" }],
      suites: [
        {
          id: "context-index",
          title: "Context Index Retrieval",
          status: "pass",
          metrics: [
            { name: "context_index_precision_at_5", value: 1, unit: "ratio" },
          ],
          cases: [
            {
              id: "context-index.auth-middleware-source",
              title: "Auth middleware source is retrieved",
              status: "pass",
              summary: "recall@5=1, precision@5=1",
            },
          ],
        },
      ],
    });
    expect(response.json().suites[0].cases[0]).not.toHaveProperty("details");
  });

  it("returns an honest empty eval report state when no local report exists", async () => {
    const evalReportDir = mkdtempSync(
      join(tmpdir(), "signal-recycler-missing-eval-report-"),
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      evalReportDir,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/evals/report",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      available: false,
      generatedAt: null,
      mode: null,
      status: null,
      reportPath: join(evalReportDir, "latest.json"),
      markdownPath: join(evalReportDir, "latest.md"),
      suites: [],
      metrics: [],
    });
  });

  it("uses the configured workdir as the default eval report directory", async () => {
    const workingDirectory = mkdtempSync(
      join(tmpdir(), "signal-recycler-workdir-eval-report-"),
    );
    const evalReportDir = join(workingDirectory, ".signal-recycler/evals");
    mkdirSync(evalReportDir, { recursive: true });
    writeFileSync(
      join(evalReportDir, "latest.json"),
      JSON.stringify({
        generatedAt: "2026-05-20T01:02:03.000Z",
        mode: "local",
        status: "pass",
        metrics: [],
        suites: [
          {
            id: "context-index",
            title: "Context Index Retrieval",
            status: "pass",
            metrics: [],
            cases: [],
          },
        ],
      }),
      "utf8",
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/evals/report",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      available: true,
      reportPath: join(evalReportDir, "latest.json"),
      suites: [{ id: "context-index" }],
    });
  });

  it("returns a validation error for unreadable eval report JSON", async () => {
    const evalReportDir = mkdtempSync(
      join(tmpdir(), "signal-recycler-invalid-eval-report-"),
    );
    writeFileSync(join(evalReportDir, "latest.json"), "{not-json", "utf8");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      evalReportDir,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/evals/report",
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      error: "Invalid eval report",
      reportPath: join(evalReportDir, "latest.json"),
    });
  });

  it("returns recent events through the firehose endpoint", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const session = store.createSession({
      projectId: TEST_APP_OPTIONS.projectId,
      title: "Firehose",
    });
    store.createEvent({
      sessionId: session.id,
      category: "codex_event",
      title: "Tracked event",
      body: "Visible in dashboard firehose",
    });
    const otherSession = store.createSession({
      projectId: "other-project",
      title: "Other Firehose",
    });
    store.createEvent({
      sessionId: otherSession.id,
      category: "codex_event",
      title: "Other project event",
      body: "Hidden from this dashboard",
    });
    store.createEvent({
      sessionId: "proxy",
      category: "memory_injection",
      title: "Current proxy event",
      body: "Visible proxy event",
      metadata: { projectId: TEST_APP_OPTIONS.projectId },
    });
    store.createEvent({
      sessionId: "proxy",
      category: "memory_injection",
      title: "Other proxy event",
      body: "Hidden proxy event",
      metadata: { projectId: "other-project" },
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/firehose/events?limit=10",
    });

    expect(response.statusCode).toBe(200);
    const titles = response
      .json()
      .map((event: { title: string }) => event.title);
    expect(titles).toEqual(
      expect.arrayContaining(["Tracked event", "Current proxy event"]),
    );
    expect(titles).not.toEqual(
      expect.arrayContaining(["Other project event", "Other proxy event"]),
    );
  });

  it("returns all project events when firehose limit is zero", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const session = store.createSession({
      projectId: TEST_APP_OPTIONS.projectId,
      title: "Complete history",
    });
    const otherSession = store.createSession({
      projectId: "other-project",
      title: "Other complete history",
    });

    for (let index = 0; index < 3; index += 1) {
      store.createEvent({
        sessionId: session.id,
        category: "codex_event",
        title: `Project event ${index}`,
        body: "Visible in complete dashboard event history",
      });
    }
    store.createEvent({
      sessionId: otherSession.id,
      category: "codex_event",
      title: "Other project event",
      body: "Hidden from this dashboard",
    });

    const limited = await app.inject({
      method: "GET",
      url: "/api/firehose/events?limit=2",
    });
    const complete = await app.inject({
      method: "GET",
      url: "/api/firehose/events?limit=0",
    });

    expect(limited.statusCode).toBe(200);
    expect(limited.json()).toHaveLength(2);
    expect(complete.statusCode).toBe(200);
    expect(
      complete.json().map((event: { title: string }) => event.title),
    ).toEqual(
      expect.arrayContaining([
        "Project event 0",
        "Project event 1",
        "Project event 2",
      ]),
    );
    expect(
      complete.json().map((event: { title: string }) => event.title),
    ).not.toContain("Other project event");
  });

  it("normalizes negative firehose limits instead of returning all project events", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const session = store.createSession({
      projectId: TEST_APP_OPTIONS.projectId,
      title: "Negative limit",
    });

    for (let index = 0; index < 3; index += 1) {
      store.createEvent({
        sessionId: session.id,
        category: "codex_event",
        title: `Project event ${index}`,
        body: "Visible in normalized limited dashboard event history",
      });
    }

    const response = await app.inject({
      method: "GET",
      url: "/api/firehose/events?limit=-1",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toHaveLength(1);
  });

  it("orders same-timestamp project firehose events by newest inserted first", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-03T00:00:00.000Z"));
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const session = store.createSession({
      projectId: TEST_APP_OPTIONS.projectId,
      title: "Stable order",
    });

    for (let index = 0; index < 3; index += 1) {
      store.createEvent({
        sessionId: session.id,
        category: "codex_event",
        title: `Project event ${index}`,
        body: "Visible in stable dashboard event history",
      });
    }

    const response = await app.inject({
      method: "GET",
      url: "/api/firehose/events?limit=3",
    });

    expect(response.statusCode).toBe(200);
    expect(
      response.json().map((event: { title: string }) => event.title),
    ).toEqual(["Project event 2", "Project event 1", "Project event 0"]);
  });

  it("lists only sessions for the current project", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const current = store.createSession({
      projectId: TEST_APP_OPTIONS.projectId,
      title: "Current project",
    });
    store.createSession({
      projectId: "other-project",
      title: "Other project",
    });

    const response = await app.inject({ method: "GET", url: "/api/sessions" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([
      expect.objectContaining({ id: current.id, title: "Current project" }),
    ]);
  });

  it("does not expose another project's session events", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const otherSession = store.createSession({
      projectId: "other-project",
      title: "Other project",
    });
    store.createEvent({
      sessionId: otherSession.id,
      category: "memory_injection",
      title: "Other project memory",
      body: "Hidden",
      metadata: { projectId: "other-project" },
    });

    const response = await app.inject({
      method: "GET",
      url: `/api/sessions/${otherSession.id}/events`,
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: "Session not found" });

    const run = await app.inject({
      method: "POST",
      url: `/api/sessions/${otherSession.id}/run`,
      payload: { prompt: "Should not run" },
    });
    expect(run.statusCode).toBe(404);
    expect(run.json()).toMatchObject({ error: "Session not found" });
  });

  it("streams future session events over SSE until the client disconnects", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const session = store.createSession({
      projectId: TEST_APP_OPTIONS.projectId,
      title: "Live SSE",
    });
    store.createEvent({
      sessionId: session.id,
      category: "codex_event",
      title: "Initial event",
      body: "Visible in the initial SSE snapshot",
    });

    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (!address || typeof address === "string")
      throw new Error("Expected app server address");
    const controller = new AbortController();

    try {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/sessions/${session.id}/events`,
        {
          headers: { Accept: "text/event-stream" },
          signal: controller.signal,
        },
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain(
        "text/event-stream",
      );

      const readTitles = waitForSseTitles(response, [
        "Initial event",
        "Future event",
      ]);
      store.createEvent({
        sessionId: session.id,
        category: "codex_event",
        title: "Future event",
        body: "Delivered after the SSE response was already open",
      });

      await expect(readTitles).resolves.toEqual([
        "Initial event",
        "Future event",
      ]);
    } finally {
      controller.abort();
      await app.close();
    }
  });

  it("resumes SSE snapshots after Last-Event-ID", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-04T00:00:00.000Z"));
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const session = store.createSession({
      projectId: TEST_APP_OPTIONS.projectId,
      title: "Resume SSE",
    });
    const first = store.createEvent({
      sessionId: session.id,
      category: "codex_event",
      title: "First event",
      body: "Already received by the SSE client",
    });
    const second = store.createEvent({
      sessionId: session.id,
      category: "codex_event",
      title: "Second event",
      body: "Should be replayed after Last-Event-ID",
    });
    const third = store.createEvent({
      sessionId: session.id,
      category: "codex_event",
      title: "Third event",
      body: "Should also be replayed after Last-Event-ID",
    });
    vi.useRealTimers();

    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (!address || typeof address === "string")
      throw new Error("Expected app server address");
    const controller = new AbortController();

    try {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/sessions/${session.id}/events`,
        {
          headers: { Accept: "text/event-stream", "Last-Event-ID": first.id },
          signal: controller.signal,
        },
      );

      expect(response.status).toBe(200);
      const frames = await readSseFrames(response, 2);

      expect(frames).toEqual([
        { id: second.id, title: "Second event" },
        { id: third.id, title: "Third event" },
      ]);
    } finally {
      controller.abort();
      await app.close();
    }
  });

  it("resumes SSE snapshots after query lastEventId", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const session = store.createSession({
      projectId: TEST_APP_OPTIONS.projectId,
      title: "Resume SSE from query",
    });
    const first = store.createEvent({
      sessionId: session.id,
      category: "codex_event",
      title: "First query event",
      body: "Already fetched before opening EventSource",
    });
    const second = store.createEvent({
      sessionId: session.id,
      category: "codex_event",
      title: "Second query event",
      body: "Should be replayed after query lastEventId",
    });

    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    if (!address || typeof address === "string")
      throw new Error("Expected app server address");
    const controller = new AbortController();

    try {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/sessions/${session.id}/events?lastEventId=${first.id}`,
        {
          headers: { Accept: "text/event-stream" },
          signal: controller.signal,
        },
      );

      expect(response.status).toBe(200);
      const frames = await readSseFrames(response, 1);

      expect(frames).toEqual([{ id: second.id, title: "Second query event" }]);
    } finally {
      controller.abort();
      await app.close();
    }
  });

  it("creates rule candidates during a run and emits ordered events", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({
          finalResponse:
            "I tried npm install and it failed. The user corrected me to use pnpm test instead.",
          items: [{ type: "message", text: "npm failed" }],
        }),
      },
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const run = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: { prompt: "Phase 1" },
    });
    const events = await app.inject({
      method: "GET",
      url: `/api/sessions/${id}/events`,
    });
    const body = run.json();

    expect(run.statusCode).toBe(200);
    expect(body.candidateRules).toEqual([
      expect.objectContaining({
        category: expect.any(String),
        rule: expect.any(String),
        reason: expect.any(String),
      }),
    ]);
    const candidate = body.candidateRules[0];
    expect(candidate.source).toMatchObject({
      kind: "event",
      sessionId: id,
      eventId: expect.stringMatching(/^event_/),
    });
    expect(candidate.confidence).toBe("high");
    expect(
      events.json().map((event: { category: string }) => event.category),
    ).toEqual(
      expect.arrayContaining([
        "codex_event",
        "classifier_result",
        "rule_candidate",
      ]),
    );
  });

  it("records the resolved adapter identity for default session run artifacts", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "mock",
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const run = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: { prompt: "Resolve the default adapter." },
    });

    expect(run.statusCode).toBe(200);
    expect(store.listEvents(id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "User prompt",
          metadata: expect.objectContaining({ adapter: "mock" }),
        }),
      ]),
    );
  });

  it("does not create duplicate memory from injected memory echoed by the run", async () => {
    delete process.env.OPENAI_API_KEY;
    const store = createStore(":memory:");
    const existing = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm test instead of npm test.",
        reason: "Manual setup rule.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({
          finalResponse:
            "Checking learned constraints from playbook... Use pnpm test instead of npm test. Applying rules before proceeding.",
          items: [{ type: "mock", injected: true }],
        }),
      },
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const run = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: { prompt: "Run package manager validation for this repo." },
    });
    const events = await app.inject({
      method: "GET",
      url: `/api/sessions/${id}/events`,
    });

    expect(run.statusCode).toBe(200);
    expect(run.json().candidateRules).toEqual([]);
    expect(
      store.listRules(TEST_APP_OPTIONS.projectId).map((rule) => rule.id),
    ).toEqual([existing.id]);
    expect(
      events.json().map((event: { category: string }) => event.category),
    ).not.toContain("rule_candidate");
    expect(
      events.json().map((event: { category: string }) => event.category),
    ).not.toContain("rule_auto_approved");
  });

  it("creates manual memories with manual provenance", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      projectId: "demo",
      workingDirectory: "/tmp/demo",
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/memories",
      payload: {
        category: "package-manager",
        rule: "Use pnpm for package management.",
        reason: "The repository uses pnpm workspaces.",
        memoryType: "command_convention",
        scope: { type: "project", value: null },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "approved",
      memoryType: "command_convention",
      source: { kind: "manual", author: "local-user" },
      syncStatus: "local",
    });
  });

  it("retains integration memories with api import provenance", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/memory/retain",
      payload: {
        category: "package-manager",
        rule: "Use pnpm test instead of npm test.",
        reason: "External integration retained this memory.",
        memoryType: "command_convention",
        scope: { type: "project", value: null },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "approved",
      source: { kind: "import", label: "api" },
    });
  });

  it("returns 400 for malformed memory retain requests", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/memory/retain",
      payload: {
        category: "package-manager",
        rule: "short",
        reason: "External integration retained this memory.",
        memoryType: "command_convention",
        scope: { type: "project", value: null },
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: "Invalid memory retain request",
      message: expect.any(String),
    });
  });

  it("creates synced memories with synced file provenance", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/memories/synced",
      payload: {
        category: "project-context",
        rule: "Follow the signal recycler section in AGENTS.md.",
        reason: "Imported from repository agent instructions.",
        path: "AGENTS.md",
        section: "signal-recycler",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "approved",
      memoryType: "synced_file",
      source: {
        kind: "synced_file",
        path: "AGENTS.md",
        section: "signal-recycler",
      },
      syncStatus: "imported",
    });
  });

  it("previews relevant memory retrieval for a prompt", async () => {
    const store = createStore(":memory:");
    const relevant = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm test instead of npm test.",
        reason: "The repo uses pnpm workspaces.",
      }).id,
    );
    store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "theme",
        rule: "Use approved theme tokens.",
        reason: "Theme work follows the design system.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/memory/retrieve",
      payload: { prompt: "run package manager validation", limit: 1 },
    });

    expect(response.statusCode).toBe(200);
    expect(
      response
        .json()
        .selected.map((decision: { memoryId: string }) => decision.memoryId),
    ).toEqual([relevant.id]);
    expect(response.json()).not.toHaveProperty("memories");

    const defaultLimit = await app.inject({
      method: "POST",
      url: "/api/memory/retrieve",
      payload: { prompt: "run package manager validation" },
    });

    expect(defaultLimit.statusCode).toBe(200);
    expect(defaultLimit.json().metrics.limit).toBe(5);
  });

  it("returns 400 for memory retrieval requests without a prompt", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/memory/retrieve",
      payload: {},
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: "Invalid memory retrieval request",
      message: expect.any(String),
    });
  });

  it("returns 400 for memory retrieval requests with an invalid limit", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/memory/retrieve",
      payload: { prompt: "run package manager validation", limit: 21 },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: "Invalid memory retrieval request",
      message: expect.any(String),
    });
  });

  it("reindexes repository context and retrieves source chunks", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory: fixtureContextRepoPath,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const emptyStatus = await app.inject({
      method: "GET",
      url: "/api/context-index/status",
    });

    expect(emptyStatus.statusCode).toBe(200);
    expect(emptyStatus.json()).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      workdir: fixtureContextRepoPath,
      totalChunks: 0,
      totalFiles: 0,
      lastIndexedAt: null,
      bySourceType: [],
    });

    const reindex = await app.inject({
      method: "POST",
      url: "/api/context-index/reindex",
    });

    expect(reindex.statusCode).toBe(200);
    expect(reindex.json()).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      workdir: fixtureContextRepoPath,
      totalChunks: expect.any(Number),
      totalFiles: expect.any(Number),
      lastIndexedAt: expect.any(String),
    });
    expect(reindex.json().totalChunks).toBeGreaterThan(0);

    const retrieval = await app.inject({
      method: "POST",
      url: "/api/context-index/retrieve",
      payload: {
        prompt: "where is auth middleware",
        limit: 5,
        sourceTypes: ["source"],
      },
    });

    expect(retrieval.statusCode).toBe(200);
    expect(retrieval.json().selected[0]).toMatchObject({
      path: "apps/web/src/middleware.ts",
      sourceType: "source",
    });
    expect(retrieval.json().metrics.indexedChunks).toBe(
      reindex.json().totalChunks,
    );

    const docsOnlyRetrieval = await app.inject({
      method: "POST",
      url: "/api/context-index/retrieve",
      payload: {
        prompt: "where is auth middleware",
        limit: 5,
        sourceTypes: ["docs"],
      },
    });

    expect(docsOnlyRetrieval.statusCode).toBe(200);
    expect(docsOnlyRetrieval.json().selected).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "README.md",
          sourceType: "docs",
        }),
      ]),
    );
    expect(
      docsOnlyRetrieval
        .json()
        .selected.every(
          (chunk: { sourceType: string }) => chunk.sourceType === "docs",
        ),
    ).toBe(true);
    expect(docsOnlyRetrieval.json().skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: "source_type_filter",
        }),
      ]),
    );
    expect(docsOnlyRetrieval.json().metrics).toMatchObject({
      indexedChunks: reindex.json().totalChunks,
      selectedChunks: docsOnlyRetrieval.json().selected.length,
    });

    const chunkDetail = await app.inject({
      method: "GET",
      url: `/api/context-index/chunks/${retrieval.json().selected[0].chunkId}`,
    });

    expect(chunkDetail.statusCode).toBe(200);
    expect(chunkDetail.json()).toMatchObject({
      id: retrieval.json().selected[0].chunkId,
      projectId: TEST_APP_OPTIONS.projectId,
      path: "apps/web/src/middleware.ts",
      sourceType: "source",
      lineStart: expect.any(Number),
      lineEnd: expect.any(Number),
      hash: retrieval.json().selected[0].hash,
      indexedAt: expect.any(String),
      text: expect.stringContaining("middleware"),
    });
  });

  it("returns 404 for missing context chunk detail requests", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory: fixtureContextRepoPath,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/context-index/chunks/ctx_missing",
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      error: "Context chunk not found",
      message: expect.any(String),
    });
  });

  it("returns 400 for malformed context retrieval requests", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/context-index/retrieve",
      payload: { prompt: "", limit: 5 },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: "Invalid context retrieval request",
      message: expect.any(String),
    });
  });

  it("does not require context index storage during app startup", async () => {
    let attempts = 0;
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
      contextIndexStoreFactory: (path) => {
        attempts += 1;
        if (attempts === 1) throw new Error("no such module: fts5");
        return createContextIndexStore(path);
      },
    });

    const health = await app.inject({ method: "GET", url: "/health" });
    const status = await app.inject({
      method: "GET",
      url: "/api/context-index/status",
    });
    const recoveredStatus = await app.inject({
      method: "GET",
      url: "/api/context-index/status",
    });

    expect(health.statusCode).toBe(200);
    expect(status.statusCode).toBe(503);
    expect(status.json()).toMatchObject({
      error: "Context index unavailable",
      message: expect.stringContaining("fts5"),
    });
    expect(recoveredStatus.statusCode).toBe(200);
    expect(attempts).toBe(2);
  });

  it("normalizes non-error context index storage initialization failures", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
      contextIndexStoreFactory: () => {
        throw "raw context index failure";
      },
    });

    const status = await app.inject({
      method: "GET",
      url: "/api/context-index/status",
    });

    expect(status.statusCode).toBe(503);
    expect(status.json()).toMatchObject({
      error: "Context index unavailable",
      message: "raw context index failure",
    });
  });

  it("does not wipe an existing context index when reindex scan fails", async () => {
    const databasePath = join(
      mkdtempSync(join(tmpdir(), "signal-recycler-context-api-")),
      "db.sqlite",
    );
    const indexedApp = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory: fixtureContextRepoPath,
      databasePath,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const firstReindex = await indexedApp.inject({
      method: "POST",
      url: "/api/context-index/reindex",
    });
    const indexedChunks = firstReindex.json().totalChunks;
    await indexedApp.close();

    const missingWorkdirApp = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory: join(databasePath, "missing-workdir"),
      databasePath,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const failedReindex = await missingWorkdirApp.inject({
      method: "POST",
      url: "/api/context-index/reindex",
    });
    const preservedStatus = await missingWorkdirApp.inject({
      method: "GET",
      url: "/api/context-index/status",
    });

    expect(indexedChunks).toBeGreaterThan(0);
    expect(failedReindex.statusCode).toBe(422);
    expect(failedReindex.json()).toMatchObject({
      error: "Context index scan failed",
      errors: [
        expect.objectContaining({
          path: ".",
          reason: "read_directory_failed",
        }),
      ],
    });
    expect(preservedStatus.json().totalChunks).toBe(indexedChunks);
  });

  it("clears an existing context index for a valid empty workdir", async () => {
    const databasePath = join(
      mkdtempSync(join(tmpdir(), "signal-recycler-context-api-empty-")),
      "db.sqlite",
    );
    const indexedApp = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory: fixtureContextRepoPath,
      databasePath,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const firstReindex = await indexedApp.inject({
      method: "POST",
      url: "/api/context-index/reindex",
    });
    const indexedChunks = firstReindex.json().totalChunks;
    await indexedApp.close();

    const emptyWorkdir = mkdtempSync(
      join(tmpdir(), "signal-recycler-context-empty-workdir-"),
    );
    const emptyApp = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory: emptyWorkdir,
      databasePath,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const reindex = await emptyApp.inject({
      method: "POST",
      url: "/api/context-index/reindex",
    });
    const status = await emptyApp.inject({
      method: "GET",
      url: "/api/context-index/status",
    });

    expect(indexedChunks).toBeGreaterThan(0);
    expect(reindex.statusCode).toBe(200);
    expect(status.json().totalChunks).toBe(0);
    expect(status.json().totalFiles).toBe(0);
  });

  it("does not replace an existing context index when reindex partially skips unreadable files", async () => {
    if (process.platform === "win32") return;

    const databasePath = join(
      mkdtempSync(join(tmpdir(), "signal-recycler-context-api-partial-")),
      "db.sqlite",
    );
    const workdir = mkdtempSync(
      join(tmpdir(), "signal-recycler-context-partial-workdir-"),
    );
    const privateDir = join(workdir, "private");
    writeFileSync(join(workdir, "README.md"), "indexed docs\n");
    mkdirSync(privateDir);
    writeFileSync(
      join(privateDir, "hidden.ts"),
      "export const hidden = true;\n",
    );

    const indexedApp = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory: workdir,
      databasePath,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const firstReindex = await indexedApp.inject({
      method: "POST",
      url: "/api/context-index/reindex",
    });
    const indexedChunks = firstReindex.json().totalChunks;
    await indexedApp.close();

    chmodSync(privateDir, 0);
    try {
      const partialApp = await createApp({
        ...TEST_APP_OPTIONS,
        workingDirectory: workdir,
        databasePath,
        store: createStore(":memory:"),
        codexRunner: {
          run: async () => ({ finalResponse: "ok", items: [] }),
        },
      });
      const failedReindex = await partialApp.inject({
        method: "POST",
        url: "/api/context-index/reindex",
      });
      const preservedStatus = await partialApp.inject({
        method: "GET",
        url: "/api/context-index/status",
      });

      expect(indexedChunks).toBeGreaterThan(1);
      expect(failedReindex.statusCode).toBe(422);
      expect(failedReindex.json()).toMatchObject({
        error: "Context index scan failed",
        errors: [
          expect.objectContaining({
            path: "private",
            reason: "read_directory_failed",
          }),
        ],
      });
      expect(preservedStatus.json().totalChunks).toBe(indexedChunks);
      await partialApp.close();
    } finally {
      chmodSync(privateDir, 0o700);
    }
  });

  it("does not include other-project memories in retrieval previews", async () => {
    const store = createStore(":memory:");
    const current = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm test instead of npm test.",
        reason: "The repo uses pnpm workspaces.",
      }).id,
    );
    const other = store.approveRule(
      store.createRuleCandidate({
        projectId: "other-project",
        category: "package-manager",
        rule: "Use npm test for this other project.",
        reason: "The other repo uses npm.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/memory/retrieve",
      payload: { prompt: "run package manager validation", limit: 5 },
    });

    const selectedIds = response
      .json()
      .selected.map((decision: { memoryId: string }) => decision.memoryId);
    const skippedIds = response
      .json()
      .skipped.map((memory: { memoryId: string }) => memory.memoryId);
    expect(response.statusCode).toBe(200);
    expect(selectedIds).toEqual([current.id]);
    expect(selectedIds).not.toContain(other.id);
    expect(skippedIds).not.toContain(other.id);
  });

  it("returns memory audit trail with source and usages", async () => {
    const databasePath = join(
      mkdtempSync(join(tmpdir(), "signal-recycler-api-")),
      "test.sqlite",
    );
    const store = createStore(databasePath);
    const app = await createApp({
      projectId: "demo",
      workingDirectory: "/tmp/demo",
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const memory = store.approveRule(
      store.createRuleCandidate({
        projectId: "demo",
        category: "package-manager",
        rule: "Use pnpm for package management.",
        reason: "The workspace uses pnpm.",
        source: { kind: "manual", author: "local-user" },
        confidence: "high",
      }).id,
    );
    const event = store.createEvent({
      sessionId: "proxy",
      category: "memory_injection",
      title: "Injected memory",
      body: "Injected 1 memory.",
      metadata: { projectId: "demo", memoryIds: [memory.id] },
    });
    store.recordMemoryUsage({
      projectId: "demo",
      memoryId: memory.id,
      sessionId: "proxy",
      eventId: event.id,
      adapter: "proxy",
      reason: "approved_project_memory",
    });
    const db = new DatabaseSync(databasePath);
    db.prepare(
      `INSERT INTO memory_usages (
        id, project_id, memory_id, session_id, event_id, adapter, reason, injected_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "usage_other_project",
      "other",
      memory.id,
      "other-session",
      "other-event",
      "proxy",
      "other_project_memory",
      "2026-01-01T00:00:00.000Z",
    );
    db.close();

    const response = await app.inject({
      method: "GET",
      url: `/api/memories/${memory.id}/audit`,
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toMatchObject({
      memory: {
        id: memory.id,
        source: { kind: "manual", author: "local-user" },
      },
      usages: [
        {
          projectId: "demo",
          memoryId: memory.id,
          sessionId: "proxy",
          eventId: event.id,
          adapter: "proxy",
          reason: "approved_project_memory",
        },
      ],
    });
    expect(body.usages).toHaveLength(1);
  });

  it("returns 404 for a memory audit trail outside the current project", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      projectId: "demo",
      workingDirectory: "/tmp/demo",
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const memory = store.approveRule(
      store.createRuleCandidate({
        projectId: "other",
        category: "package-manager",
        rule: "Use npm for this other workspace.",
        reason: "The other workspace uses npm.",
        source: { kind: "manual", author: "local-user" },
        confidence: "high",
      }).id,
    );

    const response = await app.inject({
      method: "GET",
      url: `/api/memories/${memory.id}/audit`,
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: "Memory not found" });
  });

  it("returns 404 for a missing memory audit trail", async () => {
    const app = await createApp({
      projectId: "demo",
      workingDirectory: "/tmp/demo",
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "GET",
      url: "/api/memories/does-not-exist/audit",
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: "Memory not found" });
  });

  it("creates a manually approved playbook rule", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/rules",
      payload: {
        category: "frontend",
        rule: "For frontend tasks, never modify apps/api unless explicitly asked.",
        reason: "Manual guardrail before running a broad UI prompt.",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "approved",
      category: "frontend",
      rule: "For frontend tasks, never modify apps/api unless explicitly asked.",
      reason: "Manual guardrail before running a broad UI prompt.",
    });
  });

  it("rejects non-rule memory types on the legacy rules endpoint", async () => {
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/rules",
      payload: {
        category: "frontend",
        rule: "Prefer compact controls for dense operational screens.",
        reason: "Legacy rule endpoint only accepts rule memories.",
        memoryType: "preference",
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: "Invalid memoryType",
      message: '/api/rules only accepts memoryType "rule"',
    });
  });

  it("does not approve or reject rules outside the current project", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const otherRule = store.createRuleCandidate({
      projectId: "other-project",
      category: "package-manager",
      rule: "Use npm for this other project.",
      reason: "Other project convention.",
    });

    const approve = await app.inject({
      method: "POST",
      url: `/api/rules/${otherRule.id}/approve`,
    });
    const reject = await app.inject({
      method: "POST",
      url: `/api/rules/${otherRule.id}/reject`,
    });

    expect(approve.statusCode).toBe(404);
    expect(reject.statusCode).toBe(404);
    expect(store.getRule(otherRule.id)?.status).toBe("pending");
  });

  it("does not approve or reject superseded rules", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const oldRule = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use npm for package management.",
        reason: "Old instruction.",
      }).id,
    );
    const newRule = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm for package management.",
        reason: "Corrected instruction.",
      }).id,
    );
    const superseded = store.supersedeRule(oldRule.id, newRule.id);

    const approve = await app.inject({
      method: "POST",
      url: `/api/rules/${oldRule.id}/approve`,
    });
    const reject = await app.inject({
      method: "POST",
      url: `/api/rules/${oldRule.id}/reject`,
    });

    expect(approve.statusCode).toBe(409);
    expect(approve.json()).toMatchObject({
      error: "Rule is superseded",
      message: "Superseded rules cannot be approved.",
      supersededBy: newRule.id,
    });
    expect(reject.statusCode).toBe(409);
    expect(reject.json()).toMatchObject({
      error: "Rule is superseded",
      message: "Superseded rules cannot be rejected.",
      supersededBy: newRule.id,
    });
    expect(store.getRule(oldRule.id)).toMatchObject({
      status: "approved",
      approvedAt: oldRule.approvedAt,
      supersededBy: newRule.id,
      updatedAt: superseded.updatedAt,
    });
  });

  it("returns a clear gateway error when the Codex runner fails", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error(
            "unexpected status 401 Unauthorized: Missing scopes: api.responses.write",
          );
        },
      },
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: { prompt: "Run live Codex" },
    });
    const events = store.listEvents(id);

    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({
      error: "Codex run failed",
      message: expect.stringContaining("api.responses.write"),
    });
    expect(events.some((event) => event.title === "Codex run failed")).toBe(
      true,
    );
  });

  it("uses the mock adapter selected by the run request", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("default runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          codex_sdk: {
            id: "codex_sdk",
            run: async () => {
              throw new Error("codex sdk adapter should not be used");
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: {
        prompt: "Run package manager validation for this repo.",
        adapter: "mock",
      },
    });
    const events = store.listEvents(id);

    expect(response.statusCode).toBe(200);
    expect(response.json().finalResponse).toContain("Encountered a failure");
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "codex_event",
          title: "Codex response",
          body: expect.stringContaining("Encountered a failure"),
        }),
      ]),
    );
  });

  it("replays a prior session from its recorded prompt artifact", async () => {
    const store = createStore(":memory:");
    const prompts: string[] = [];
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async (input) => {
              prompts.push(input.prompt);
              return {
                finalResponse: `mocked ${prompts.length}`,
                items: [{ type: "mock" }],
              };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Original" },
    });
    const id = session.json().id;
    await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: { prompt: "Run package manager validation.", adapter: "mock" },
    });

    const replay = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/replay`,
    });

    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({
      sourceSessionId: id,
      prompt: "Run package manager validation.",
      adapter: "mock",
      replaySession: {
        title: "Replay: Original",
        projectId: TEST_APP_OPTIONS.projectId,
      },
      result: {
        finalResponse: "mocked 2",
      },
    });
    const replaySessionId = replay.json().replaySession.id;
    expect(replaySessionId).not.toBe(id);
    expect(prompts).toEqual([
      "Run package manager validation.",
      "Run package manager validation.",
    ]);
    expect(store.listEvents(replaySessionId)[0]).toMatchObject({
      title: "User prompt",
      body: "Run package manager validation.",
      metadata: {
        phase: "input",
        replayOfSessionId: id,
        adapter: "mock",
      },
    });
  });

  it("rejects replay when the source session has no prompt artifact", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const replay = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/replay`,
    });

    expect(replay.statusCode).toBe(409);
    expect(replay.json()).toMatchObject({
      error: "Replay unavailable",
      message: "Session does not have a recorded user prompt artifact.",
    });
  });

  it("compares a prior prompt with and without memory for owned-session adapters", async () => {
    const store = createStore(":memory:");
    const rule = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm for package scripts.",
        reason: "The workspace uses pnpm.",
      }).id,
    );
    const prompts: string[] = [];
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async (input) => {
              prompts.push(input.prompt);
              return {
                finalResponse: input.prompt.includes(
                  "Use pnpm for package scripts.",
                )
                  ? "with memory"
                  : "without memory",
                items: [{ type: "mock" }],
              };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Original" },
    });
    const id = session.json().id;
    await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: {
        prompt: "Please run package manager validation with pnpm.",
        adapter: "mock",
      },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(200);
    expect(compare.json()).toMatchObject({
      sourceSessionId: id,
      prompt: "Please run package manager validation with pnpm.",
      adapter: "mock",
      withMemory: {
        result: { finalResponse: "with memory" },
      },
      withoutMemory: {
        result: { finalResponse: "without memory" },
      },
      summary: {
        responsesDiffer: true,
      },
    });
    expect(prompts).toHaveLength(3);
    expect(prompts[1]).toContain("Use pnpm for package scripts.");
    expect(prompts[2]).not.toContain("Use pnpm for package scripts.");
    const withMemoryEvents = store.listEvents(
      compare.json().withMemory.session.id,
    );
    const withoutMemoryEvents = store.listEvents(
      compare.json().withoutMemory.session.id,
    );
    expect(
      withMemoryEvents.find((event) => event.category === "memory_injection")
        ?.metadata,
    ).toMatchObject({
      adapter: "mock",
      memoryIds: [rule.id],
    });
    expect(
      withoutMemoryEvents.some(
        (event) => event.category === "memory_retrieval",
      ),
    ).toBe(false);
  });

  it("returns durable file-change artifacts for compare child sessions", async () => {
    const workingDirectory = mkdtempSync(
      join(tmpdir(), "signal-recycler-compare-artifacts-"),
    );
    execFileSync("git", ["-C", workingDirectory, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.name", "Signal Recycler Test"],
      { stdio: "ignore" },
    );
    writeFileSync(join(workingDirectory, "answer.txt"), "baseline\n", "utf8");
    execFileSync("git", ["-C", workingDirectory, "add", "answer.txt"], {
      stdio: "ignore",
    });
    execFileSync("git", ["-C", workingDirectory, "commit", "-m", "initial"], {
      stdio: "ignore",
    });
    const store = createStore(":memory:");
    const adapterWorkdirs: string[] = [];
    store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm for package scripts.",
        reason: "The workspace uses pnpm.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async (input) => {
              if (!input.workingDirectory)
                throw new Error("Expected compare leg working directory");
              adapterWorkdirs.push(input.workingDirectory);
              const content = input.prompt.includes(
                "Use pnpm for package scripts.",
              )
                ? "with memory\n"
                : "without memory\n";
              writeFileSync(
                join(input.workingDirectory, "answer.txt"),
                content,
                "utf8",
              );
              return {
                finalResponse: content.trim(),
                items: [
                  {
                    id: `patch_${content.trim().replaceAll(" ", "_")}`,
                    type: "file_change",
                    status: "completed",
                    changes: [{ path: "answer.txt", kind: "update" }],
                  },
                ],
              };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Original" },
    });
    const id = session.json().id;
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: "Please run package manager validation with pnpm.",
      metadata: { phase: "input", adapter: "mock" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(200);
    expect(
      compare.json().withMemory.result.fileChangeArtifacts[0],
    ).toMatchObject({
      kind: "file_change",
      adapter: "mock",
      files: [
        {
          path: "answer.txt",
          changeKind: "update",
          applyStatus: "completed",
          captureStatus: "captured",
        },
      ],
    });
    expect(
      compare.json().withMemory.result.fileChangeArtifacts[0].files[0].hunks[0]
        .lines,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "add", content: "with memory" }),
      ]),
    );
    expect(
      compare.json().withoutMemory.result.fileChangeArtifacts[0].files[0],
    ).toMatchObject({
      path: "answer.txt",
      captureStatus: "captured",
    });
    expect(
      compare.json().withoutMemory.result.fileChangeArtifacts[0].files[0]
        .hunks[0].lines,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "add", content: "without memory" }),
      ]),
    );
    expect(adapterWorkdirs).toHaveLength(2);
    expect(adapterWorkdirs[0]).not.toBe(workingDirectory);
    expect(adapterWorkdirs[1]).not.toBe(workingDirectory);
    expect(adapterWorkdirs[0]).not.toBe(adapterWorkdirs[1]);
    expect(
      execFileSync(
        "git",
        ["-C", workingDirectory, "status", "--porcelain=v1"],
        { encoding: "utf8" },
      ),
    ).toBe("");
    const childEvents = [
      ...store.listEvents(compare.json().withMemory.session.id),
      ...store.listEvents(compare.json().withoutMemory.session.id),
    ];
    expect(
      childEvents.filter((event) => event.category === "file_change_artifact"),
    ).toHaveLength(2);
    expect(
      childEvents.filter((event) => event.title === "Compare workdir isolated"),
    ).toHaveLength(2);
    expect(
      childEvents.filter((event) => event.title === "Compare workdir isolated"),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metadata: expect.objectContaining({
            isolated: true,
            strategy: "git_worktree",
          }),
        }),
      ]),
    );
  });

  it("isolates compare child sessions with dirty tracked and untracked source files", async () => {
    const workingDirectory = mkdtempSync(
      join(tmpdir(), "signal-recycler-compare-dirty-snapshot-"),
    );
    execFileSync("git", ["-C", workingDirectory, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.name", "Signal Recycler Test"],
      { stdio: "ignore" },
    );
    writeFileSync(
      join(workingDirectory, ".gitignore"),
      "ignored-cache/\n",
      "utf8",
    );
    writeFileSync(join(workingDirectory, "answer.txt"), "baseline\n", "utf8");
    writeFileSync(
      join(workingDirectory, "context.txt"),
      "clean context\n",
      "utf8",
    );
    execFileSync(
      "git",
      [
        "-C",
        workingDirectory,
        "add",
        ".gitignore",
        "answer.txt",
        "context.txt",
      ],
      {
        stdio: "ignore",
      },
    );
    execFileSync("git", ["-C", workingDirectory, "commit", "-m", "initial"], {
      stdio: "ignore",
    });
    writeFileSync(
      join(workingDirectory, "context.txt"),
      "dirty tracked context\n",
      "utf8",
    );
    writeFileSync(
      join(workingDirectory, "scratch.md"),
      "dirty untracked note\n",
      "utf8",
    );
    mkdirSync(join(workingDirectory, "ignored-cache"), { recursive: true });
    writeFileSync(
      join(workingDirectory, "ignored-cache", "build.log"),
      "ignored build output\n",
      "utf8",
    );
    const sourceStatusBefore = execFileSync(
      "git",
      ["-C", workingDirectory, "status", "--porcelain=v1"],
      {
        encoding: "utf8",
      },
    );
    const store = createStore(":memory:");
    const adapterWorkdirs: string[] = [];
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async (input) => {
              if (!input.workingDirectory)
                throw new Error("Expected compare leg working directory");
              adapterWorkdirs.push(input.workingDirectory);
              expect(
                readFileSync(
                  join(input.workingDirectory, "context.txt"),
                  "utf8",
                ),
              ).toBe("dirty tracked context\n");
              expect(
                readFileSync(
                  join(input.workingDirectory, "scratch.md"),
                  "utf8",
                ),
              ).toBe("dirty untracked note\n");
              expect(
                existsSync(
                  join(input.workingDirectory, "ignored-cache", "build.log"),
                ),
              ).toBe(false);
              const content = input.prompt.includes(
                "Use pnpm for package scripts.",
              )
                ? "with dirty memory\n"
                : "without dirty memory\n";
              writeFileSync(
                join(input.workingDirectory, "answer.txt"),
                content,
                "utf8",
              );
              return {
                finalResponse: content.trim(),
                items: [
                  {
                    id: `dirty_patch_${content.trim().replaceAll(" ", "_")}`,
                    type: "file_change",
                    status: "completed",
                    changes: [{ path: "answer.txt", kind: "update" }],
                  },
                ],
              };
            },
          },
        },
      }),
    });
    store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm for package scripts.",
        reason: "The workspace uses pnpm.",
      }).id,
    );
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Dirty source" },
    });
    const id = session.json().id;
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: "Please inspect the dirty baseline.",
      metadata: { phase: "input", adapter: "mock" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(200);
    expect(
      compare.json().withMemory.result.fileChangeArtifacts[0].files[0],
    ).toMatchObject({
      path: "answer.txt",
      captureStatus: "captured",
    });
    expect(
      compare.json().withoutMemory.result.fileChangeArtifacts[0].files[0],
    ).toMatchObject({
      path: "answer.txt",
      captureStatus: "captured",
    });
    expect(adapterWorkdirs).toHaveLength(2);
    expect(adapterWorkdirs[0]).not.toBe(workingDirectory);
    expect(adapterWorkdirs[1]).not.toBe(workingDirectory);
    expect(adapterWorkdirs[0]).not.toBe(adapterWorkdirs[1]);
    expect(
      execFileSync(
        "git",
        ["-C", workingDirectory, "status", "--porcelain=v1"],
        { encoding: "utf8" },
      ),
    ).toBe(sourceStatusBefore);
    const childEvents = [
      ...store.listEvents(compare.json().withMemory.session.id),
      ...store.listEvents(compare.json().withoutMemory.session.id),
    ];
    expect(
      childEvents.filter((event) => event.title === "Compare workdir isolated"),
    ).toHaveLength(2);
    expect(
      childEvents.filter((event) => event.title === "Compare workdir isolated"),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metadata: expect.objectContaining({
            isolated: true,
            strategy: "git_worktree_overlay",
          }),
        }),
      ]),
    );
  });

  it("copies untracked directory entries into dirty compare overlays", async () => {
    const workingDirectory = mkdtempSync(
      join(tmpdir(), "signal-recycler-compare-untracked-dir-"),
    );
    execFileSync("git", ["-C", workingDirectory, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.name", "Signal Recycler Test"],
      {
        stdio: "ignore",
      },
    );
    writeFileSync(
      join(workingDirectory, "context.txt"),
      "clean context\n",
      "utf8",
    );
    execFileSync("git", ["-C", workingDirectory, "add", "context.txt"], {
      stdio: "ignore",
    });
    execFileSync("git", ["-C", workingDirectory, "commit", "-m", "initial"], {
      stdio: "ignore",
    });
    writeFileSync(
      join(workingDirectory, "context.txt"),
      "dirty context\n",
      "utf8",
    );
    const nestedRepo = join(workingDirectory, "scratch-repo");
    mkdirSync(nestedRepo, { recursive: true });
    execFileSync("git", ["-C", nestedRepo, "init"], { stdio: "ignore" });
    writeFileSync(join(nestedRepo, "note.txt"), "nested note\n", "utf8");
    const store = createStore(":memory:");
    const adapterWorkdirs: string[] = [];
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async (input) => {
              if (!input.workingDirectory)
                throw new Error("Expected compare leg working directory");
              adapterWorkdirs.push(input.workingDirectory);
              expect(
                readFileSync(
                  join(input.workingDirectory, "scratch-repo", "note.txt"),
                  "utf8",
                ),
              ).toBe("nested note\n");
              return { finalResponse: "saw untracked directory", items: [] };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Untracked directory" },
    });
    const id = session.json().id;
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: "Read the untracked directory.",
      metadata: { phase: "input", adapter: "mock" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(200);
    expect(adapterWorkdirs).toHaveLength(2);
    expect(adapterWorkdirs[0]).not.toBe(workingDirectory);
    expect(adapterWorkdirs[1]).not.toBe(workingDirectory);
  });

  it("falls back to the source workdir when ignored baseline files are present", async () => {
    const workingDirectory = mkdtempSync(
      join(tmpdir(), "signal-recycler-compare-ignored-"),
    );
    execFileSync("git", ["-C", workingDirectory, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.name", "Signal Recycler Test"],
      { stdio: "ignore" },
    );
    writeFileSync(join(workingDirectory, ".gitignore"), ".env\n", "utf8");
    writeFileSync(join(workingDirectory, "README.md"), "baseline\n", "utf8");
    execFileSync(
      "git",
      ["-C", workingDirectory, "add", ".gitignore", "README.md"],
      { stdio: "ignore" },
    );
    execFileSync("git", ["-C", workingDirectory, "commit", "-m", "initial"], {
      stdio: "ignore",
    });
    writeFileSync(join(workingDirectory, ".env"), "TOKEN=test\n", "utf8");
    const store = createStore(":memory:");
    const adapterWorkdirs: string[] = [];
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async (input) => {
              if (!input.workingDirectory)
                throw new Error("Expected compare leg working directory");
              adapterWorkdirs.push(input.workingDirectory);
              if (!existsSync(join(input.workingDirectory, ".env"))) {
                throw new Error("ignored baseline missing");
              }
              return { finalResponse: "saw ignored baseline", items: [] };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Ignored" },
    });
    const id = session.json().id;
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: "Read the ignored baseline.",
      metadata: { phase: "input", adapter: "mock" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(200);
    expect(adapterWorkdirs).toEqual([workingDirectory, workingDirectory]);
    const childEvents = [
      ...store.listEvents(compare.json().withMemory.session.id),
      ...store.listEvents(compare.json().withoutMemory.session.id),
    ];
    expect(
      childEvents.filter(
        (event) => event.title === "Compare workdir isolation unavailable",
      ),
    ).toHaveLength(2);
    expect(
      childEvents.filter(
        (event) => event.title === "Compare workdir isolation unavailable",
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metadata: expect.objectContaining({
            isolated: false,
            reason: expect.stringContaining("ignored files"),
            strategy: "original_workdir",
          }),
        }),
      ]),
    );
  });

  it("falls back to the source workdir when submodules have local changes", async () => {
    const submoduleSource = mkdtempSync(
      join(tmpdir(), "signal-recycler-submodule-source-"),
    );
    execFileSync("git", ["-C", submoduleSource, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", submoduleSource, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", submoduleSource, "config", "user.name", "Signal Recycler Test"],
      { stdio: "ignore" },
    );
    writeFileSync(join(submoduleSource, "tool.txt"), "baseline\n", "utf8");
    execFileSync("git", ["-C", submoduleSource, "add", "tool.txt"], {
      stdio: "ignore",
    });
    execFileSync("git", ["-C", submoduleSource, "commit", "-m", "initial"], {
      stdio: "ignore",
    });
    const workingDirectory = mkdtempSync(
      join(tmpdir(), "signal-recycler-compare-submodule-"),
    );
    execFileSync("git", ["-C", workingDirectory, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.name", "Signal Recycler Test"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      [
        "-C",
        workingDirectory,
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        submoduleSource,
        "vendor/tool",
      ],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", workingDirectory, "commit", "-am", "add submodule"],
      { stdio: "ignore" },
    );
    writeFileSync(
      join(workingDirectory, "vendor/tool/tool.txt"),
      "modified\n",
      "utf8",
    );
    const store = createStore(":memory:");
    const adapterWorkdirs: string[] = [];
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async (input) => {
              if (!input.workingDirectory)
                throw new Error("Expected compare leg working directory");
              adapterWorkdirs.push(input.workingDirectory);
              return { finalResponse: "saw submodule baseline", items: [] };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Submodule" },
    });
    const id = session.json().id;
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: "Read the submodule baseline.",
      metadata: { phase: "input", adapter: "mock" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(200);
    expect(adapterWorkdirs).toEqual([workingDirectory, workingDirectory]);
    const childEvents = [
      ...store.listEvents(compare.json().withMemory.session.id),
      ...store.listEvents(compare.json().withoutMemory.session.id),
    ];
    expect(
      childEvents.filter(
        (event) => event.title === "Compare workdir isolation unavailable",
      ),
    ).toHaveLength(2);
    expect(
      childEvents.filter(
        (event) => event.title === "Compare workdir isolation unavailable",
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metadata: expect.objectContaining({
            isolated: false,
            reason: expect.stringContaining("local changes"),
            strategy: "original_workdir",
          }),
        }),
      ]),
    );
  });

  it("falls back to the source workdir when submodule gitlinks point at a different commit", async () => {
    const submoduleSource = mkdtempSync(
      join(tmpdir(), "signal-recycler-submodule-gitlink-source-"),
    );
    execFileSync("git", ["-C", submoduleSource, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", submoduleSource, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", submoduleSource, "config", "user.name", "Signal Recycler Test"],
      { stdio: "ignore" },
    );
    writeFileSync(join(submoduleSource, "tool.txt"), "baseline\n", "utf8");
    execFileSync("git", ["-C", submoduleSource, "add", "tool.txt"], {
      stdio: "ignore",
    });
    execFileSync("git", ["-C", submoduleSource, "commit", "-m", "initial"], {
      stdio: "ignore",
    });
    const workingDirectory = mkdtempSync(
      join(tmpdir(), "signal-recycler-compare-submodule-gitlink-"),
    );
    execFileSync("git", ["-C", workingDirectory, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.name", "Signal Recycler Test"],
      {
        stdio: "ignore",
      },
    );
    execFileSync(
      "git",
      [
        "-C",
        workingDirectory,
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        submoduleSource,
        "vendor/tool",
      ],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", workingDirectory, "commit", "-am", "add submodule"],
      { stdio: "ignore" },
    );
    writeFileSync(join(submoduleSource, "tool.txt"), "new commit\n", "utf8");
    execFileSync("git", ["-C", submoduleSource, "commit", "-am", "second"], {
      stdio: "ignore",
    });
    const secondCommit = execFileSync(
      "git",
      ["-C", submoduleSource, "rev-parse", "HEAD"],
      {
        encoding: "utf8",
      },
    ).trim();
    execFileSync(
      "git",
      ["-C", join(workingDirectory, "vendor/tool"), "fetch", "origin"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", join(workingDirectory, "vendor/tool"), "checkout", secondCommit],
      {
        stdio: "ignore",
      },
    );
    const store = createStore(":memory:");
    const adapterWorkdirs: string[] = [];
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async (input) => {
              if (!input.workingDirectory)
                throw new Error("Expected compare leg working directory");
              adapterWorkdirs.push(input.workingDirectory);
              return {
                finalResponse: "saw submodule gitlink baseline",
                items: [],
              };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Gitlink" },
    });
    const id = session.json().id;
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: "Read the submodule gitlink baseline.",
      metadata: { phase: "input", adapter: "mock" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(200);
    expect(adapterWorkdirs).toEqual([workingDirectory, workingDirectory]);
    const childEvents = [
      ...store.listEvents(compare.json().withMemory.session.id),
      ...store.listEvents(compare.json().withoutMemory.session.id),
    ];
    expect(
      childEvents.filter(
        (event) => event.title === "Compare workdir isolation unavailable",
      ),
    ).toHaveLength(2);
    expect(
      childEvents.filter(
        (event) => event.title === "Compare workdir isolation unavailable",
      ),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metadata: expect.objectContaining({
            isolated: false,
            reason: expect.stringContaining("submodule commit changes"),
            strategy: "original_workdir",
          }),
        }),
      ]),
    );
  });

  it("ignores unsafe .gitmodules paths when checking dirty submodules", async () => {
    const externalRepo = mkdtempSync(
      join(tmpdir(), "signal-recycler-external-submodule-path-"),
    );
    execFileSync("git", ["-C", externalRepo, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", externalRepo, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", externalRepo, "config", "user.name", "Signal Recycler Test"],
      { stdio: "ignore" },
    );
    writeFileSync(join(externalRepo, "external.txt"), "baseline\n", "utf8");
    execFileSync("git", ["-C", externalRepo, "add", "external.txt"], {
      stdio: "ignore",
    });
    execFileSync("git", ["-C", externalRepo, "commit", "-m", "initial"], {
      stdio: "ignore",
    });
    writeFileSync(
      join(externalRepo, "external.txt"),
      "dirty external\n",
      "utf8",
    );
    const workingDirectory = mkdtempSync(
      join(tmpdir(), "signal-recycler-compare-unsafe-gitmodules-"),
    );
    execFileSync("git", ["-C", workingDirectory, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.name", "Signal Recycler Test"],
      {
        stdio: "ignore",
      },
    );
    writeFileSync(
      join(workingDirectory, ".gitmodules"),
      `[submodule "external"]\n\tpath = ${relative(workingDirectory, externalRepo)}\n\turl = ${externalRepo}\n`,
      "utf8",
    );
    writeFileSync(join(workingDirectory, "context.txt"), "baseline\n", "utf8");
    execFileSync(
      "git",
      ["-C", workingDirectory, "add", ".gitmodules", "context.txt"],
      { stdio: "ignore" },
    );
    execFileSync("git", ["-C", workingDirectory, "commit", "-m", "initial"], {
      stdio: "ignore",
    });
    writeFileSync(
      join(workingDirectory, "context.txt"),
      "dirty local\n",
      "utf8",
    );
    const store = createStore(":memory:");
    const adapterWorkdirs: string[] = [];
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async (input) => {
              if (!input.workingDirectory)
                throw new Error("Expected compare leg working directory");
              adapterWorkdirs.push(input.workingDirectory);
              expect(
                readFileSync(
                  join(input.workingDirectory, "context.txt"),
                  "utf8",
                ),
              ).toBe("dirty local\n");
              return {
                finalResponse: "ignored unsafe submodule path",
                items: [],
              };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Unsafe gitmodules" },
    });
    const id = session.json().id;
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: "Read the local dirty baseline.",
      metadata: { phase: "input", adapter: "mock" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(200);
    expect(adapterWorkdirs).toHaveLength(2);
    expect(adapterWorkdirs[0]).not.toBe(workingDirectory);
    expect(adapterWorkdirs[1]).not.toBe(workingDirectory);
    const childEvents = [
      ...store.listEvents(compare.json().withMemory.session.id),
      ...store.listEvents(compare.json().withoutMemory.session.id),
    ];
    expect(
      childEvents.filter((event) => event.title === "Compare workdir isolated"),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metadata: expect.objectContaining({
            isolated: true,
            strategy: "git_worktree_overlay",
          }),
        }),
      ]),
    );
  });

  it("ignores non-path and non-submodule .gitmodules entries when checking dirty submodules", async () => {
    const externalRepo = mkdtempSync(
      join(tmpdir(), "signal-recycler-non-submodule-external-"),
    );
    execFileSync("git", ["-C", externalRepo, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", externalRepo, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", externalRepo, "config", "user.name", "Signal Recycler Test"],
      { stdio: "ignore" },
    );
    writeFileSync(join(externalRepo, "external.txt"), "baseline\n", "utf8");
    execFileSync("git", ["-C", externalRepo, "add", "external.txt"], {
      stdio: "ignore",
    });
    execFileSync("git", ["-C", externalRepo, "commit", "-m", "initial"], {
      stdio: "ignore",
    });
    writeFileSync(
      join(externalRepo, "external.txt"),
      "dirty external\n",
      "utf8",
    );
    const workingDirectory = mkdtempSync(
      join(tmpdir(), "signal-recycler-compare-gitmodules-keys-"),
    );
    execFileSync("git", ["-C", workingDirectory, "init"], { stdio: "ignore" });
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.email", "test@example.com"],
      { stdio: "ignore" },
    );
    execFileSync(
      "git",
      ["-C", workingDirectory, "config", "user.name", "Signal Recycler Test"],
      {
        stdio: "ignore",
      },
    );
    mkdirSync(join(workingDirectory, "tools/not-a-submodule"), {
      recursive: true,
    });
    symlinkSync(externalRepo, join(workingDirectory, "linked-external"));
    writeFileSync(
      join(workingDirectory, ".gitmodules"),
      [
        `[submodule "pathlib"]`,
        `\turl = ${externalRepo}`,
        `[submodule "normal"]`,
        `\tpath = tools/not-a-submodule`,
        `\turl = ${externalRepo}`,
        `[submodule "linked"]`,
        `\tpath = linked-external`,
        `\turl = ${externalRepo}`,
        "",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(join(workingDirectory, "context.txt"), "baseline\n", "utf8");
    execFileSync(
      "git",
      ["-C", workingDirectory, "add", ".gitmodules", "context.txt"],
      { stdio: "ignore" },
    );
    execFileSync("git", ["-C", workingDirectory, "commit", "-m", "initial"], {
      stdio: "ignore",
    });
    writeFileSync(
      join(workingDirectory, "context.txt"),
      "dirty local\n",
      "utf8",
    );
    const store = createStore(":memory:");
    const adapterWorkdirs: string[] = [];
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async (input) => {
              if (!input.workingDirectory)
                throw new Error("Expected compare leg working directory");
              adapterWorkdirs.push(input.workingDirectory);
              expect(
                readFileSync(
                  join(input.workingDirectory, "context.txt"),
                  "utf8",
                ),
              ).toBe("dirty local\n");
              return {
                finalResponse: "ignored invalid gitmodules entries",
                items: [],
              };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Gitmodules keys" },
    });
    const id = session.json().id;
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: "Read the local dirty baseline.",
      metadata: { phase: "input", adapter: "mock" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(200);
    expect(adapterWorkdirs).toHaveLength(2);
    expect(adapterWorkdirs[0]).not.toBe(workingDirectory);
    expect(adapterWorkdirs[1]).not.toBe(workingDirectory);
  });

  it("does not let compare legs create or approve project memory", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async () => ({
              finalResponse:
                "I tried npm install and it failed. The user corrected me to use pnpm test instead.",
              items: [{ type: "message", text: "npm failed" }],
            }),
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Compare only" },
    });
    const id = session.json().id;
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: "Replay the package manager validation.",
      metadata: { phase: "input", adapter: "mock" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(200);
    expect(compare.json().withMemory.result.candidateRules).toEqual([]);
    expect(compare.json().withoutMemory.result.candidateRules).toEqual([]);
    expect(store.listRules(TEST_APP_OPTIONS.projectId)).toEqual([]);
    const childEventCategories = [
      ...store.listEvents(compare.json().withMemory.session.id),
      ...store.listEvents(compare.json().withoutMemory.session.id),
    ].map((event) => event.category);
    expect(childEventCategories).not.toContain("rule_candidate");
    expect(childEventCategories).not.toContain("rule_auto_approved");
  });

  it("infers legacy compare adapters only from execution events", async () => {
    const store = createStore(":memory:");
    const prompts: string[] = [];
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async (input) => {
              prompts.push(input.prompt);
              return {
                finalResponse: "mock response",
                items: [{ type: "mock" }],
              };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Legacy" },
    });
    const id = session.json().id;
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: "Run package manager validation.",
      metadata: { phase: "input" },
    });
    store.createEvent({
      sessionId: id,
      category: "memory_injection",
      title: "Injected 1 memory",
      body: "Injected legacy memory.",
      metadata: { adapter: "mock" },
    });
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "Replay created",
      body: "Later bookkeeping event should not define original execution adapter.",
      metadata: { adapter: "codex_cli" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(200);
    expect(compare.json()).toMatchObject({ adapter: "mock" });
    expect(prompts).toEqual([
      "Run package manager validation.",
      "Run package manager validation.",
    ]);
  });

  it("returns a structured compare failure when the inferred adapter is no longer configured", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {},
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;
    store.createEvent({
      sessionId: id,
      category: "codex_event",
      title: "User prompt",
      body: "Run through the historical CLI adapter.",
      metadata: { phase: "input", adapter: "codex_cli" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(502);
    expect(compare.json()).toMatchObject({
      error: "Compare failed",
      message: "Codex CLI adapter is not configured",
    });
  });

  it("records a terminal failure event when a compare leg fails", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          mock: {
            id: "mock",
            run: async () => {
              throw new Error("compare adapter failed");
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: { title: "Failing compare" },
    });
    const id = session.json().id;
    await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: { prompt: "Run package manager validation.", adapter: "mock" },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(502);
    expect(compare.json()).toMatchObject({
      error: "Compare failed",
      message: "compare adapter failed",
    });
    const childSessions = store
      .listSessions(TEST_APP_OPTIONS.projectId)
      .filter((item) => item.id !== id);
    expect(childSessions).toHaveLength(1);
    const [childSession] = childSessions;
    if (!childSession)
      throw new Error("Expected a failed compare child session");
    expect(childSession).toMatchObject({
      title: "Compare with memory: Failing compare",
    });
    expect(store.listEvents(childSession.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: "Compare failed",
          body: "compare adapter failed",
          metadata: expect.objectContaining({
            phase: "codex_error",
            compareOfSessionId: id,
            compareMode: "with_memory",
            adapter: "mock",
          }),
        }),
      ]),
    );
  });

  it("rejects compare for sessions without an owned-session memory envelope adapter", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "default", items: [] }),
      },
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;
    await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: { prompt: "Run through default compatibility path." },
    });

    const compare = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/compare`,
    });

    expect(compare.statusCode).toBe(409);
    expect(compare.json()).toMatchObject({
      error: "Compare unavailable",
      message:
        "Compare requires an owned-session adapter with memory envelope support.",
    });
  });

  it("keeps default mock-mode session runs on the Codex SDK adapter compatibility path", async () => {
    vi.stubEnv("SIGNAL_RECYCLER_MOCK_CODEX", "1");
    const store = createStore(":memory:");
    const rule = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm for package scripts.",
        reason: "The workspace uses pnpm.",
      }).id,
    );
    const codexSdkAdapter = createCodexSdkAdapter({
      store,
      apiPort: 3001,
      projectId: TEST_APP_OPTIONS.projectId,
      workingDirectory: TEST_APP_OPTIONS.workingDirectory,
    });
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: codexSdkAdapter,
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: { codex_sdk: codexSdkAdapter },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: { prompt: "Please run package manager validation with pnpm." },
    });
    const events = store.listEvents(id);

    expect(response.statusCode).toBe(200);
    expect(response.json().finalResponse).toContain(
      "Use pnpm for package scripts.",
    );
    expect(events.map((event) => event.category)).toEqual(
      expect.arrayContaining([
        "proxy_request",
        "memory_retrieval",
        "memory_injection",
      ]),
    );
    expect(
      events.find((event) => event.category === "proxy_request"),
    ).toMatchObject({
      title: "Codex SDK routed through proxy",
      metadata: {
        approvedRulesAvailable: 1,
        workingDirectory: TEST_APP_OPTIONS.workingDirectory,
      },
    });
    expect(
      events.find((event) => event.category === "memory_injection")?.metadata,
    ).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      adapter: "mock-codex",
      reason: "approved_project_memory",
      memoryIds: [rule.id],
      retrieval: expect.objectContaining({
        query: "Please run package manager validation with pnpm.",
        metrics: expect.objectContaining({ selectedMemories: 1 }),
      }),
    });
  });

  it("uses the app-provided adapter registry for default session runs", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          codex_sdk: {
            id: "codex_sdk",
            run: async () => ({
              finalResponse: "registry adapter response",
              items: [{ type: "registry" }],
            }),
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: {
        prompt: "Run through default registry adapter.",
        adapter: "default",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      finalResponse: "registry adapter response",
      items: [{ type: "registry" }],
    });
  });

  it("injects memory and working directory into configured Codex CLI adapter runs", async () => {
    const store = createStore(":memory:");
    const rule = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm for package scripts.",
        reason: "The workspace uses pnpm.",
      }).id,
    );
    let capturedPrompt = "";
    let capturedWorkingDirectory: string | undefined;
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          codex_cli: {
            id: "codex_cli",
            run: async (input) => {
              capturedPrompt = input.prompt;
              capturedWorkingDirectory = input.workingDirectory;
              return {
                finalResponse: "codex cli response",
                items: [{ type: "cli" }],
              };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: {
        prompt: "Please run package manager validation with pnpm.",
        adapter: "codex_cli",
      },
    });
    const events = store.listEvents(id);

    expect(response.statusCode).toBe(200);
    expect(capturedPrompt).toContain("Use pnpm for package scripts.");
    expect(capturedWorkingDirectory).toBe(TEST_APP_OPTIONS.workingDirectory);
    expect(events.map((event) => event.category)).toEqual(
      expect.arrayContaining(["memory_retrieval", "memory_injection"]),
    );
    expect(
      events.find((event) => event.category === "memory_injection")?.metadata,
    ).toMatchObject({
      adapter: "codex_cli",
      memoryIds: [rule.id],
    });
  });

  it("injects indexed source context into owned session adapter runs", async () => {
    const store = createStore(":memory:");
    const workdir = mkdtempSync(
      join(tmpdir(), "signal-recycler-session-context-workdir-"),
    );
    mkdirSync(join(workdir, "apps/api/src"), { recursive: true });
    writeFileSync(
      join(workdir, "apps/api/src/app.ts"),
      [
        "import Fastify from 'fastify';",
        "",
        "export function createApp() {",
        "  const app = Fastify();",
        "  app.register(sessionRoutes);",
        "}",
        "",
        "const sessionRoutes = {};",
        "",
        "The Fastify app registers session routes before context index routes.",
      ].join("\n"),
    );
    writeFileSync(
      join(workdir, "README.md"),
      "Signal Recycler manages memory for coding agents.\n",
    );
    const scanned = scanContextIndex({
      projectId: TEST_APP_OPTIONS.projectId,
      workdir,
      indexedAt: "2026-05-17T00:00:00.000Z",
    });
    const contextIndexDbPath = join(
      mkdtempSync(join(tmpdir(), "signal-recycler-session-context-")),
      "context.sqlite",
    );
    const contextStore = createContextIndexStore(contextIndexDbPath);
    contextStore.upsertChunks({
      projectId: TEST_APP_OPTIONS.projectId,
      workdir,
      chunks: scanned.chunks.map(
        ({ projectId: _projectId, ...chunk }) => chunk,
      ),
    });
    contextStore.close();
    let capturedPrompt = "";
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory: workdir,
      contextIndexDbPath,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          codex_cli: {
            id: "codex_cli",
            run: async (input) => {
              capturedPrompt = input.prompt;
              return {
                finalResponse: "codex cli response",
                items: [{ type: "cli" }],
              };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: {
        prompt: "How are session routes registered in the Fastify app?",
        adapter: "codex_cli",
      },
    });
    const events = store.listEvents(id);

    expect(response.statusCode).toBe(200);
    expect(capturedPrompt).toContain("<signal-recycler-project-context>");
    expect(capturedPrompt).toContain("apps/api/src/app.ts:1-10");
    expect(events.map((event) => event.category)).toEqual(
      expect.arrayContaining(["context_retrieval", "context_injection"]),
    );
    expect(
      events.find((event) => event.category === "context_retrieval")?.metadata,
    ).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      query: "How are session routes registered in the Fastify app?",
      selected: [
        expect.objectContaining({
          path: "apps/api/src/app.ts",
          lineStart: 1,
          lineEnd: 10,
        }),
      ],
      metrics: expect.objectContaining({
        indexedChunks: 2,
        selectedChunks: 1,
        skippedChunks: 1,
      }),
    });
    expect(
      events.find((event) => event.category === "context_injection")?.metadata,
    ).toMatchObject({
      adapter: "codex_cli",
      reason: "indexed_project_context",
      sources: [
        expect.objectContaining({
          path: "apps/api/src/app.ts",
          hash: expect.stringMatching(/^[a-f0-9]{64}$/),
        }),
      ],
    });
  });

  it("uses the app database path as the owned-session context index fallback", async () => {
    const store = createStore(":memory:");
    const workdir = mkdtempSync(
      join(tmpdir(), "signal-recycler-session-context-fallback-workdir-"),
    );
    writeFileSync(
      join(workdir, "AGENTS.md"),
      "Use pnpm type-check before reporting TypeScript changes.\n",
    );
    const scanned = scanContextIndex({
      projectId: TEST_APP_OPTIONS.projectId,
      workdir,
      indexedAt: "2026-05-17T00:00:00.000Z",
    });
    const databasePath = join(
      mkdtempSync(join(tmpdir(), "signal-recycler-session-context-fallback-")),
      "db.sqlite",
    );
    const contextStore = createContextIndexStore(databasePath);
    contextStore.upsertChunks({
      projectId: TEST_APP_OPTIONS.projectId,
      workdir,
      chunks: scanned.chunks.map(
        ({ projectId: _projectId, ...chunk }) => chunk,
      ),
    });
    contextStore.close();
    let capturedPrompt = "";
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory: workdir,
      databasePath,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          codex_cli: {
            id: "codex_cli",
            run: async (input) => {
              capturedPrompt = input.prompt;
              return {
                finalResponse: "codex cli response",
                items: [{ type: "cli" }],
              };
            },
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: {
        prompt: "Which type-check command should be used?",
        adapter: "codex_cli",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(capturedPrompt).toContain(
      "Use pnpm type-check before reporting TypeScript changes.",
    );
    expect(
      store
        .listEvents(id)
        .some((event) => event.category === "context_injection"),
    ).toBe(true);
  });

  it("shares the default in-memory context index between reindex and owned session runs", async () => {
    const store = createStore(":memory:");
    let capturedPrompt = "";
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      workingDirectory: fixtureContextRepoPath,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          codex_cli: {
            id: "codex_cli",
            run: async (input) => {
              capturedPrompt = input.prompt;
              return {
                finalResponse: "codex cli response",
                items: [{ type: "cli" }],
              };
            },
          },
        },
      }),
    });
    const reindex = await app.inject({
      method: "POST",
      url: "/api/context-index/reindex",
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: {
        prompt: "Which pnpm type-check instruction applies?",
        adapter: "codex_cli",
      },
    });

    expect(reindex.statusCode).toBe(200);
    expect(response.statusCode).toBe(200);
    expect(capturedPrompt).toContain("<signal-recycler-project-context>");
    expect(capturedPrompt).toContain(
      "Use pnpm type-check before reporting TypeScript changes as complete.",
    );
    expect(
      store
        .listEvents(id)
        .some((event) => event.category === "context_injection"),
    ).toBe(true);
  });

  it("does not initialize context index storage for session adapter paths without owned envelopes", async () => {
    let contextStoreAttempts = 0;
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => {
          throw new Error("legacy runner should not be used");
        },
      },
      contextIndexStoreFactory: () => {
        contextStoreAttempts += 1;
        throw new Error("context index should not be opened");
      },
      agentAdapterRegistry: createAgentAdapterRegistry({
        defaultAdapter: "codex_sdk",
        adapters: {
          codex_sdk: {
            id: "codex_sdk",
            run: async (input) => ({
              finalResponse: input.prompt,
              items: [{ type: "sdk" }],
            }),
          },
        },
      }),
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: {
        prompt: "Run through Codex SDK compatibility path.",
        adapter: "codex_sdk",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(contextStoreAttempts).toBe(0);
    expect(
      store
        .listEvents(id)
        .some((event) => event.category === "context_retrieval"),
    ).toBe(false);
  });

  it("returns a clear error when the Codex CLI adapter is selected before configuration", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({
          finalResponse: "default runner response",
          items: [],
        }),
      },
    });
    const session = await app.inject({
      method: "POST",
      url: "/api/sessions",
      payload: {},
    });
    const id = session.json().id;

    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${id}/run`,
      payload: {
        prompt: "Run package manager validation for this repo.",
        adapter: "codex_cli",
      },
    });

    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({
      error: "Codex run failed",
      message: "Agent adapter is not configured: codex_cli",
    });
  });

  it("does not reject proxy requests before the handler when content-length is stale", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      ),
    );

    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: createStore(":memory:"),
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "content-length": "9999",
      },
      payload: JSON.stringify({ input: "hello" }),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
  });

  it("records injection audit events and usage rows on proxy requests", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      ),
    );
    const store = createStore(":memory:");
    const manualRule = store.createRuleCandidate({
      projectId: TEST_APP_OPTIONS.projectId,
      category: "tooling",
      rule: "Use pnpm for package scripts.",
      reason: "Manual setup rule.",
    });
    store.approveRule(manualRule.id);
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy",
      },
      payload: JSON.stringify({ input: "Use pnpm for package scripts." }),
    });
    const events = store.listEvents("proxy");

    expect(response.statusCode).toBe(200);
    expect(
      events.find((event) => event.category === "proxy_request")?.metadata,
    ).toMatchObject({
      injectedRules: 1,
    });
    const memoryEvent = events.find(
      (event) => event.category === "memory_injection",
    );
    expect(memoryEvent?.metadata).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      adapter: "proxy",
      method: "POST",
      path: "/v1/responses",
      memoryIds: [manualRule.id],
    });
    expect(store.listMemoryUsages(manualRule.id)).toHaveLength(1);
    expect(store.getRule(manualRule.id)?.lastUsedAt).not.toBeNull();
  });

  it("retrieves and injects only relevant memories on proxy requests", async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const store = createStore(":memory:");
    const relevant = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm for package scripts.",
        reason: "The workspace uses pnpm.",
      }).id,
    );
    const unrelated = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "theme",
        rule: "Use approved theme tokens.",
        reason: "Theme work follows the design system.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-retrieval",
      },
      payload: JSON.stringify({
        input: "Please run package manager validation with pnpm.",
      }),
    });
    const forwardedBody = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body),
    );
    const events = store.listEvents("proxy-retrieval");
    const retrievalEvent = events.find(
      (event) => event.category === "memory_retrieval",
    );
    const memoryEvent = events.find(
      (event) => event.category === "memory_injection",
    );

    expect(response.statusCode).toBe(200);
    expect(forwardedBody.input).toContain("Use pnpm for package scripts.");
    expect(forwardedBody.input).not.toContain("Use approved theme tokens.");
    expect(retrievalEvent?.metadata).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      query: "Please run package manager validation with pnpm.",
      selected: [expect.objectContaining({ memoryId: relevant.id })],
      skipped: [expect.objectContaining({ memoryId: unrelated.id })],
      metrics: {
        approvedMemories: 2,
        selectedMemories: 1,
        skippedMemories: 1,
        limit: 5,
      },
    });
    expect(memoryEvent?.metadata).toMatchObject({
      memoryIds: [relevant.id],
      retrieval: {
        query: "Please run package manager validation with pnpm.",
        selected: [expect.objectContaining({ memoryId: relevant.id })],
        skipped: [expect.objectContaining({ memoryId: unrelated.id })],
        metrics: expect.objectContaining({ selectedMemories: 1 }),
      },
    });
    expect(store.listMemoryUsages(relevant.id)).toHaveLength(1);
    expect(store.listMemoryUsages(unrelated.id)).toHaveLength(0);
  });

  it("does not retrieve from an existing injected playbook on proxy requests", async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const store = createStore(":memory:");
    const relevant = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm test instead of npm test.",
        reason: "This repo uses pnpm workspaces.",
      }).id,
    );
    const unrelated = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "theme",
        rule: "Use approved theme tokens for UI theme changes.",
        reason: "Theme work follows the design system.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-existing-playbook",
      },
      payload: JSON.stringify({
        input: [
          {
            type: "message",
            role: "system",
            content: renderPlaybookBlock([relevant, unrelated]),
          },
          {
            type: "message",
            role: "user",
            content: "Run package manager validation for this repo.",
          },
        ],
      }),
    });
    const forwardedBody = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body),
    );
    const events = store.listEvents("proxy-existing-playbook");
    const retrievalEvent = events.find(
      (event) => event.category === "memory_retrieval",
    );
    const memoryEvent = events.find(
      (event) => event.category === "memory_injection",
    );

    expect(response.statusCode).toBe(200);
    expect(forwardedBody.input[0].content).toContain(
      "Use pnpm test instead of npm test.",
    );
    expect(forwardedBody.input[0].content).not.toContain(
      "Use approved theme tokens for UI theme changes.",
    );
    expect(retrievalEvent?.metadata).toMatchObject({
      query: "Run package manager validation for this repo.",
      selected: [expect.objectContaining({ memoryId: relevant.id })],
      skipped: [expect.objectContaining({ memoryId: unrelated.id })],
      metrics: expect.objectContaining({
        selectedMemories: 1,
        skippedMemories: 1,
      }),
    });
    expect(memoryEvent?.metadata).toMatchObject({
      memoryIds: [relevant.id],
      retrieval: expect.objectContaining({
        metrics: expect.objectContaining({
          selectedMemories: 1,
          skippedMemories: 1,
        }),
      }),
    });
    expect(store.listMemoryUsages(relevant.id)).toHaveLength(1);
    expect(store.listMemoryUsages(unrelated.id)).toHaveLength(0);
  });

  it("does not retrieve or inject memory into internal classifier proxy requests", async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const store = createStore(":memory:");
    const relevant = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm test instead of npm test.",
        reason: "This repo uses pnpm workspaces.",
      }).id,
    );
    store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "theme",
        rule: "Use approved theme tokens for UI theme changes.",
        reason: "Theme work follows the design system.",
      }).id,
    );
    const classifierBody = {
      model: "gpt-5.1-mini",
      input: [
        {
          role: "system",
          content: "Classify this Codex turn for Signal Recycler.",
        },
        {
          role: "user",
          content: JSON.stringify({
            prompt: "Run package manager validation for this repo.",
            finalResponse:
              "Checking learned constraints from playbook... Use pnpm test instead of npm test.",
            items: [
              {
                injectedPrompt: renderPlaybookBlock(
                  store.listApprovedRules(TEST_APP_OPTIONS.projectId),
                ),
              },
            ],
          }),
        },
      ],
      text: {
        format: {
          name: "signal_recycler_classifier",
        },
      },
    };
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-classifier",
      },
      payload: JSON.stringify(classifierBody),
    });
    const forwardedBody = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body),
    );
    const events = store.listEvents("proxy-classifier");

    expect(response.statusCode).toBe(200);
    expect(forwardedBody).toEqual(classifierBody);
    expect(events.some((event) => event.category === "memory_retrieval")).toBe(
      false,
    );
    expect(events.some((event) => event.category === "memory_injection")).toBe(
      false,
    );
    expect(
      events.find((event) => event.category === "proxy_request")?.metadata,
    ).toMatchObject({
      internalSignalRecyclerRequest: true,
      injectedRules: 0,
    });
    expect(store.listMemoryUsages(relevant.id)).toHaveLength(0);
  });

  it("detects internal classifier proxy requests by prompt marker without schema metadata", async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const store = createStore(":memory:");
    const relevant = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm test instead of npm test.",
        reason: "This repo uses pnpm workspaces.",
      }).id,
    );
    const classifierBody = {
      model: "gpt-5.1-mini",
      input: [
        {
          role: "system",
          content: "Classify this Codex turn for Signal Recycler.",
        },
        {
          role: "user",
          content: JSON.stringify({
            prompt: "Run package manager validation for this repo.",
            finalResponse: "Use pnpm test instead of npm test.",
          }),
        },
      ],
    };
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-classifier-marker",
      },
      payload: JSON.stringify(classifierBody),
    });
    const forwardedBody = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body),
    );
    const events = store.listEvents("proxy-classifier-marker");

    expect(response.statusCode).toBe(200);
    expect(forwardedBody).toEqual(classifierBody);
    expect(events.some((event) => event.category === "memory_retrieval")).toBe(
      false,
    );
    expect(events.some((event) => event.category === "memory_injection")).toBe(
      false,
    );
    expect(
      events.find((event) => event.category === "proxy_request")?.metadata,
    ).toMatchObject({
      internalSignalRecyclerRequest: true,
      injectedRules: 0,
    });
    expect(store.listMemoryUsages(relevant.id)).toHaveLength(0);
  });

  it("does not treat user-quoted classifier marker text as an internal request", async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const store = createStore(":memory:");
    const memory = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm test instead of npm test.",
        reason: "This repo uses pnpm workspaces.",
      }).id,
    );
    const body = {
      input: [
        {
          role: "user",
          content:
            "Debug this proxy text: Classify this Codex turn for Signal Recycler. Then run package manager validation.",
        },
      ],
    };
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-user-marker-quote",
      },
      payload: JSON.stringify(body),
    });
    const forwardedBody = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body),
    );
    const events = store.listEvents("proxy-user-marker-quote");

    expect(response.statusCode).toBe(200);
    expect(forwardedBody.input[0].content).toContain(
      "Use pnpm test instead of npm test.",
    );
    expect(
      events.find((event) => event.category === "memory_retrieval")?.metadata,
    ).toMatchObject({
      metrics: expect.objectContaining({ selectedMemories: 1 }),
    });
    expect(
      events.find((event) => event.category === "proxy_request")?.metadata,
    ).toMatchObject({
      internalSignalRecyclerRequest: false,
      injectedRules: 1,
    });
    expect(store.listMemoryUsages(memory.id)).toHaveLength(1);
  });

  it("does not inject all approved memories when proxy retrieval selects nothing", async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const store = createStore(":memory:");
    const memory = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm for package scripts.",
        reason: "The workspace uses pnpm.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-no-retrieval-hit",
      },
      payload: JSON.stringify({ input: "Investigate frobnicator latency." }),
    });
    const forwardedBody = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body),
    );
    const events = store.listEvents("proxy-no-retrieval-hit");

    expect(response.statusCode).toBe(200);
    expect(forwardedBody.input).toBe("Investigate frobnicator latency.");
    expect(
      events.find((event) => event.category === "memory_retrieval")?.metadata,
    ).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      query: "Investigate frobnicator latency.",
      selected: [],
      skipped: [expect.objectContaining({ memoryId: memory.id })],
      metrics: expect.objectContaining({
        selectedMemories: 0,
        skippedMemories: 1,
      }),
    });
    expect(events.some((event) => event.category === "memory_injection")).toBe(
      false,
    );
    expect(store.listMemoryUsages(memory.id)).toHaveLength(0);
    expect(store.getRule(memory.id)?.lastUsedAt).toBeNull();
  });

  it("does not inject all approved memories when proxy retrieval has only stopwords", async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const store = createStore(":memory:");
    const memory = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm for package scripts.",
        reason: "The workspace uses pnpm.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-stopword-retrieval",
      },
      payload: JSON.stringify({ input: "the and of to" }),
    });
    const forwardedBody = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body),
    );
    const events = store.listEvents("proxy-stopword-retrieval");

    expect(response.statusCode).toBe(200);
    expect(forwardedBody.input).toBe("the and of to");
    expect(forwardedBody.input).not.toContain("Use pnpm for package scripts.");
    expect(
      events.find((event) => event.category === "memory_retrieval")?.metadata,
    ).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      query: "the and of to",
      selected: [],
      skipped: [expect.objectContaining({ memoryId: memory.id })],
      metrics: expect.objectContaining({
        approvedMemories: 1,
        selectedMemories: 0,
        skippedMemories: 1,
      }),
    });
    expect(events.some((event) => event.category === "memory_injection")).toBe(
      false,
    );
    expect(store.listMemoryUsages(memory.id)).toHaveLength(0);
    expect(store.getRule(memory.id)?.lastUsedAt).toBeNull();
  });

  it("does not inject memories for low-signal generic proxy prompts", async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const store = createStore(":memory:");
    const packageManager = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm test instead of npm test.",
        reason: "This repo uses pnpm workspaces.",
      }).id,
    );
    const theme = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "theme",
        rule: "Use approved theme tokens for UI theme changes.",
        reason: "Theme work follows the design system.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-low-signal-retrieval",
      },
      payload: JSON.stringify({ input: "test" }),
    });
    const forwardedBody = JSON.parse(
      String(fetchMock.mock.calls[0]?.[1]?.body),
    );
    const events = store.listEvents("proxy-low-signal-retrieval");

    expect(response.statusCode).toBe(200);
    expect(forwardedBody.input).toBe("test");
    expect(forwardedBody.input).not.toContain(
      "Use pnpm test instead of npm test.",
    );
    expect(forwardedBody.input).not.toContain("Use approved theme tokens");
    expect(
      events.find((event) => event.category === "memory_retrieval")?.metadata,
    ).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      query: "test",
      selected: [],
      skipped: [
        expect.objectContaining({ memoryId: packageManager.id }),
        expect.objectContaining({ memoryId: theme.id }),
      ],
      metrics: expect.objectContaining({
        approvedMemories: 2,
        selectedMemories: 0,
        skippedMemories: 2,
      }),
    });
    expect(events.some((event) => event.category === "memory_injection")).toBe(
      false,
    );
    expect(store.listMemoryUsages(packageManager.id)).toHaveLength(0);
    expect(store.listMemoryUsages(theme.id)).toHaveLength(0);
  });

  it("skips retrieval when proxy request has no query fields", async () => {
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const store = createStore(":memory:");
    const memory = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm for package scripts.",
        reason: "The workspace uses pnpm.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-missing-query",
      },
      payload: JSON.stringify({ metadata: { source: "test" } }),
    });
    const forwardedText = String(fetchMock.mock.calls[0]?.[1]?.body);
    const forwardedBody = JSON.parse(forwardedText);
    const events = store.listEvents("proxy-missing-query");

    expect(response.statusCode).toBe(200);
    expect(forwardedBody).toEqual({ metadata: { source: "test" } });
    expect(forwardedText).not.toContain("<signal-recycler-playbook>");
    expect(forwardedText).not.toContain("Use pnpm for package scripts.");
    expect(events.some((event) => event.category === "memory_retrieval")).toBe(
      false,
    );
    expect(events.some((event) => event.category === "memory_injection")).toBe(
      false,
    );
    expect(store.listMemoryUsages(memory.id)).toHaveLength(0);
    expect(store.getRule(memory.id)?.lastUsedAt).toBeNull();
  });

  it("does not record proxy memory usage for requests without an injected body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      ),
    );
    const store = createStore(":memory:");
    const memory = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "tooling",
        rule: "Use pnpm for package scripts.",
        reason: "Manual setup rule.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "GET",
      url: "/proxy/v1/models",
      headers: {
        "x-signal-recycler-session-id": "proxy-get",
      },
    });
    const events = store.listEvents("proxy-get");

    expect(response.statusCode).toBe(200);
    expect(events.some((event) => event.category === "memory_injection")).toBe(
      false,
    );
    expect(store.listMemoryUsages(memory.id)).toHaveLength(0);
    expect(store.getRule(memory.id)?.lastUsedAt).toBeNull();
  });

  it("does not record proxy memory usage for invalid JSON string bodies", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      ),
    );
    const store = createStore(":memory:");
    const memory = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "tooling",
        rule: "Use pnpm for package scripts.",
        reason: "Manual setup rule.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "text/plain",
        "x-signal-recycler-session-id": "proxy-invalid-json",
      },
      payload: "{ invalid json",
    });
    const events = store.listEvents("proxy-invalid-json");

    expect(response.statusCode).toBe(200);
    expect(events.some((event) => event.category === "memory_injection")).toBe(
      false,
    );
    expect(store.listMemoryUsages(memory.id)).toHaveLength(0);
    expect(store.getRule(memory.id)?.lastUsedAt).toBeNull();
  });

  it("does not record proxy memory usage for non-injectable request bodies", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      ),
    );
    const store = createStore(":memory:");
    const memory = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "tooling",
        rule: "Use pnpm for package scripts.",
        reason: "Manual setup rule.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-array",
      },
      payload: JSON.stringify(["hello"]),
    });
    const events = store.listEvents("proxy-array");

    expect(response.statusCode).toBe(200);
    expect(events.some((event) => event.category === "memory_injection")).toBe(
      false,
    );
    expect(store.listMemoryUsages(memory.id)).toHaveLength(0);
    expect(store.getRule(memory.id)?.lastUsedAt).toBeNull();
  });

  it("does not record proxy memory usage when upstream forwarding fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("upstream unavailable");
      }),
    );
    const store = createStore(":memory:");
    const memory = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "tooling",
        rule: "Use pnpm for package scripts.",
        reason: "Manual setup rule.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-upstream-fail",
      },
      payload: JSON.stringify({ input: "hello" }),
    });
    const events = store.listEvents("proxy-upstream-fail");

    expect(response.statusCode).toBe(500);
    expect(events.some((event) => event.category === "memory_injection")).toBe(
      false,
    );
    expect(store.listMemoryUsages(memory.id)).toHaveLength(0);
    expect(store.getRule(memory.id)?.lastUsedAt).toBeNull();
  });

  it("does not fail proxy responses when memory audit persistence fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      ),
    );
    const store = createStore(":memory:");
    const memory = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "tooling",
        rule: "Use pnpm for package scripts.",
        reason: "Manual setup rule.",
      }).id,
    );
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store: {
        ...store,
        recordMemoryInjectionEvent: () => {
          throw new Error("audit unavailable");
        },
      },
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "POST",
      url: "/proxy/v1/responses",
      headers: {
        "content-type": "application/json",
        "x-signal-recycler-session-id": "proxy-audit-fail",
      },
      payload: JSON.stringify({ input: "Use pnpm for package scripts." }),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(
      store
        .listEvents("proxy-audit-fail")
        .some((event) => event.category === "memory_injection"),
    ).toBe(false);
    expect(store.listMemoryUsages(memory.id)).toHaveLength(0);
  });

  it("rejects SSRF attempts in proxy route when origin does not match", async () => {
    const store = createStore(":memory:");
    const app = await createApp({
      ...TEST_APP_OPTIONS,
      store,
      upstreamBaseUrl: "https://api.openai.com/v1/",
      codexRunner: {
        run: async () => ({ finalResponse: "ok", items: [] }),
      },
    });

    const response = await app.inject({
      method: "GET",
      url: "/proxy/http://malicious.com",
      headers: {
        "x-signal-recycler-session-id": "proxy-ssrf",
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it("validates injectable memories before recording injection events", () => {
    const store = createStore(":memory:");
    const memory = store.createRuleCandidate({
      projectId: TEST_APP_OPTIONS.projectId,
      category: "tooling",
      rule: "Use pnpm for package scripts.",
      reason: "Pending rules are not injectable.",
    });

    expect(() =>
      recordMemoryInjection({
        store,
        projectId: TEST_APP_OPTIONS.projectId,
        sessionId: "service-validation",
        adapter: "proxy",
        memories: [memory],
        reason: "approved_project_memory",
      }),
    ).toThrow("Rule is not injectable");
    expect(store.listEvents("service-validation")).toHaveLength(0);
    expect(store.listMemoryUsages(memory.id)).toHaveLength(0);
  });

  it("records injection audit events and usage rows from the mock Codex runner", async () => {
    vi.stubEnv("SIGNAL_RECYCLER_MOCK_CODEX", "1");
    const store = createStore(":memory:");
    const rule = store.createRuleCandidate({
      projectId: TEST_APP_OPTIONS.projectId,
      category: "theme",
      rule: "Use the approved theme tokens.",
      reason: "Manual demo rule.",
    });
    store.approveRule(rule.id);
    const runner = createCodexRunner({
      store,
      apiPort: 3001,
      projectId: TEST_APP_OPTIONS.projectId,
      workingDirectory: TEST_APP_OPTIONS.workingDirectory,
    });

    await runner.run({ sessionId: "codex-runner", prompt: "Apply the theme." });
    const events = store.listEvents("codex-runner");
    const memoryEvent = events.find(
      (event) => event.category === "memory_injection",
    );

    expect(events.map((event) => event.category)).toEqual([
      "proxy_request",
      "memory_retrieval",
      "memory_injection",
    ]);
    expect(events[0]?.metadata).toMatchObject({ approvedRulesAvailable: 1 });
    expect(
      events.find((event) => event.category === "memory_retrieval")?.metadata,
    ).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      query: "Apply the theme.",
      selected: [expect.objectContaining({ memoryId: rule.id })],
      metrics: expect.objectContaining({ selectedMemories: 1 }),
    });
    expect(memoryEvent?.metadata).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      adapter: "mock-codex",
      memoryIds: [rule.id],
      retrieval: expect.objectContaining({
        query: "Apply the theme.",
        metrics: expect.objectContaining({ selectedMemories: 1 }),
      }),
    });
    expect(store.listMemoryUsages(rule.id)).toHaveLength(1);
    expect(store.getRule(rule.id)?.lastUsedAt).not.toBeNull();
  });

  it("retrieves and injects only relevant memories from the mock Codex runner", async () => {
    vi.stubEnv("SIGNAL_RECYCLER_MOCK_CODEX", "1");
    const store = createStore(":memory:");
    const unrelated = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "theme",
        rule: "Use the approved theme tokens.",
        reason: "Manual demo rule.",
      }).id,
    );
    const relevant = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "package-manager",
        rule: "Use pnpm for package scripts.",
        reason: "The workspace uses pnpm.",
      }).id,
    );
    const runner = createCodexRunner({
      store,
      apiPort: 3001,
      projectId: TEST_APP_OPTIONS.projectId,
      workingDirectory: TEST_APP_OPTIONS.workingDirectory,
    });

    const result = await runner.run({
      sessionId: "codex-runner-retrieval",
      prompt: "Please run package manager validation with pnpm.",
    });
    const events = store.listEvents("codex-runner-retrieval");
    const memoryEvent = events.find(
      (event) => event.category === "memory_injection",
    );

    expect(result.finalResponse).toContain("Use pnpm for package scripts.");
    expect(result.finalResponse).not.toContain(
      "Use the approved theme tokens.",
    );
    expect(events.map((event) => event.category)).toEqual([
      "proxy_request",
      "memory_retrieval",
      "memory_injection",
    ]);
    expect(
      events.find((event) => event.category === "memory_retrieval")?.metadata,
    ).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      query: "Please run package manager validation with pnpm.",
      selected: [expect.objectContaining({ memoryId: relevant.id })],
      skipped: [expect.objectContaining({ memoryId: unrelated.id })],
      metrics: expect.objectContaining({
        selectedMemories: 1,
        skippedMemories: 1,
      }),
    });
    expect(memoryEvent?.metadata).toMatchObject({
      projectId: TEST_APP_OPTIONS.projectId,
      adapter: "mock-codex",
      memoryIds: [relevant.id],
      retrieval: expect.objectContaining({
        query: "Please run package manager validation with pnpm.",
        metrics: expect.objectContaining({ selectedMemories: 1 }),
      }),
    });
    expect(store.listMemoryUsages(relevant.id)).toHaveLength(1);
    expect(store.listMemoryUsages(unrelated.id)).toHaveLength(0);
  });

  it("does not inject an unrelated approved memory from the mock Codex runner", async () => {
    vi.stubEnv("SIGNAL_RECYCLER_MOCK_CODEX", "1");
    const store = createStore(":memory:");
    const unrelated = store.approveRule(
      store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "theme",
        rule: "Use approved theme tokens for UI changes.",
        reason: "Theme work follows the design system.",
      }).id,
    );
    const runner = createCodexRunner({
      store,
      apiPort: 3001,
      projectId: TEST_APP_OPTIONS.projectId,
      workingDirectory: TEST_APP_OPTIONS.workingDirectory,
    });

    const result = await runner.run({
      sessionId: "codex-runner-no-relevant-memory",
      prompt: "Run package manager validation for this repo.",
    });
    const events = store.listEvents("codex-runner-no-relevant-memory");

    expect(result.finalResponse).not.toContain("Use approved theme tokens");
    expect(result.items).toEqual([
      {
        type: "mock",
        injected: "Run package manager validation for this repo.",
      },
    ]);
    expect(
      events.find((event) => event.category === "memory_retrieval")?.metadata,
    ).toMatchObject({
      selected: [],
      skipped: [expect.objectContaining({ memoryId: unrelated.id })],
      metrics: expect.objectContaining({
        selectedMemories: 0,
        skippedMemories: 1,
      }),
    });
    expect(events.some((event) => event.category === "memory_injection")).toBe(
      false,
    );
    expect(store.listMemoryUsages(unrelated.id)).toHaveLength(0);
  });

  it("does not fail mock Codex runs when memory audit persistence fails", async () => {
    vi.stubEnv("SIGNAL_RECYCLER_MOCK_CODEX", "1");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const store = createStore(":memory:");
      const rule = store.createRuleCandidate({
        projectId: TEST_APP_OPTIONS.projectId,
        category: "theme",
        rule: "Use the approved theme tokens.",
        reason: "Manual demo rule.",
      });
      store.approveRule(rule.id);
      const runner = createCodexRunner({
        store: {
          ...store,
          recordMemoryInjectionEvent: () => {
            throw new Error("audit unavailable");
          },
        },
        apiPort: 3001,
        projectId: TEST_APP_OPTIONS.projectId,
        workingDirectory: TEST_APP_OPTIONS.workingDirectory,
      });

      const result = await runner.run({
        sessionId: "codex-audit-fail",
        prompt: "Apply the theme.",
      });

      expect(result.finalResponse).toContain(
        "Checking learned constraints from playbook",
      );
      expect(store.listMemoryUsages(rule.id)).toHaveLength(0);
      expect(warn).toHaveBeenCalledWith(
        "[signal-recycler] Mock Codex memory audit failed",
        expect.any(Error),
      );
    } finally {
      warn.mockRestore();
    }
  });
});

async function waitForSseTitles(
  response: Response,
  expectedTitles: string[],
): Promise<string[]> {
  if (!response.body) throw new Error("Expected SSE response body");
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  const titles: string[] = [];
  let buffer = "";

  const readUntilExpected = async () => {
    while (!expectedTitles.every((title) => titles.includes(title))) {
      const { value, done } = await reader.read();
      if (done)
        throw new Error(`SSE stream ended before ${expectedTitles.join(", ")}`);
      buffer += decoder.decode(value, { stream: true });

      let delimiterIndex = buffer.indexOf("\n\n");
      while (delimiterIndex >= 0) {
        const frame = buffer.slice(0, delimiterIndex);
        buffer = buffer.slice(delimiterIndex + 2);
        const dataLine = frame
          .split("\n")
          .find((line) => line.startsWith("data: "));
        if (dataLine) {
          const event = JSON.parse(dataLine.slice("data: ".length)) as {
            title: string;
          };
          titles.push(event.title);
        }
        delimiterIndex = buffer.indexOf("\n\n");
      }
    }
    return titles.filter((title) => expectedTitles.includes(title));
  };

  return Promise.race([
    readUntilExpected(),
    new Promise<string[]>((_, reject) => {
      setTimeout(
        () =>
          reject(
            new Error(`Timed out waiting for ${expectedTitles.join(", ")}`),
          ),
        1000,
      );
    }),
  ]);
}

async function readSseFrames(
  response: Response,
  expectedCount: number,
): Promise<Array<{ id: string | null; title: string }>> {
  if (!response.body) throw new Error("Expected SSE response body");
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  const frames: Array<{ id: string | null; title: string }> = [];
  let buffer = "";

  const readUntilExpected = async () => {
    while (frames.length < expectedCount) {
      const { value, done } = await reader.read();
      if (done)
        throw new Error(`SSE stream ended before ${expectedCount} frames`);
      buffer += decoder.decode(value, { stream: true });

      let delimiterIndex = buffer.indexOf("\n\n");
      while (delimiterIndex >= 0) {
        const frame = buffer.slice(0, delimiterIndex);
        buffer = buffer.slice(delimiterIndex + 2);
        const lines = frame.split("\n");
        const idLine = lines.find((line) => line.startsWith("id: "));
        const dataLine = lines.find((line) => line.startsWith("data: "));
        if (dataLine) {
          const event = JSON.parse(dataLine.slice("data: ".length)) as {
            title: string;
          };
          frames.push({
            id: idLine?.slice("id: ".length) ?? null,
            title: event.title,
          });
        }
        delimiterIndex = buffer.indexOf("\n\n");
      }
    }
    return frames;
  };

  return Promise.race([
    readUntilExpected(),
    new Promise<Array<{ id: string | null; title: string }>>((_, reject) => {
      setTimeout(
        () =>
          reject(
            new Error(`Timed out waiting for ${expectedCount} SSE frames`),
          ),
        1000,
      );
    }),
  ]);
}

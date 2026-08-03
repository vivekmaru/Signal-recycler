import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { type ContextChunk } from "@signal-recycler/shared";
import { createStore } from "../store.js";
import { buildContextEnvelope } from "./contextEnvelope.js";
import { scanContextIndex } from "./contextIndexScanner.js";
import { createContextIndexStore, type ContextIndexStore } from "./contextIndexStore.js";

function createContextStoreWithChunks() {
  const store = createContextIndexStore(
    join(mkdtempSync(join(tmpdir(), "ctx-envelope-")), "context.sqlite")
  );
  store.upsertChunks({
    projectId: "demo",
    workdir: "/repo",
    chunks: [
      {
        sourceType: "source",
        path: "apps/api/src/app.ts",
        lineStart: 10,
        lineEnd: 18,
        hash: "hash_app_context_0001",
        mtimeMs: 1,
        sizeBytes: 120,
        text: "The Fastify app registers session routes before context index routes.",
        indexedAt: "2026-05-17T00:00:00.000Z"
      },
      {
        sourceType: "docs",
        path: "README.md",
        lineStart: 1,
        lineEnd: 6,
        hash: "hash_readme_context_0001",
        mtimeMs: 1,
        sizeBytes: 120,
        text: "Signal Recycler is a local control plane for agent memory.",
        indexedAt: "2026-05-17T00:00:00.000Z"
      }
    ]
  });
  return store;
}

describe("context envelope", () => {
  it("retrieves selected memory, injects it into the prompt, emits audit events, and records usage", () => {
    const store = createStore(":memory:");
    const selected = store.approveRule(
      store.createRuleCandidate({
        projectId: "demo",
        category: "package-manager",
        rule: "Use pnpm for package scripts.",
        reason: "The workspace uses pnpm."
      }).id
    );
    const skipped = store.approveRule(
      store.createRuleCandidate({
        projectId: "demo",
        category: "theme",
        rule: "Use approved theme tokens for UI changes.",
        reason: "Theme work follows the design system."
      }).id
    );

    const result = buildContextEnvelope({
      store,
      projectId: "demo",
      sessionId: "session-context",
      adapter: "mock",
      prompt: "Please run package manager validation with pnpm."
    });
    const events = store.listEvents("session-context");

    expect(result.prompt).toContain("Use pnpm for package scripts.");
    expect(result.prompt).not.toContain("Use approved theme tokens for UI changes.");
    expect(result.memoryIds).toEqual([selected.id]);
    expect(result.retrieval).toMatchObject({
      query: "Please run package manager validation with pnpm.",
      selected: [expect.objectContaining({ memoryId: selected.id })],
      skipped: [expect.objectContaining({ memoryId: skipped.id })],
      metrics: {
        approvedMemories: 2,
        selectedMemories: 1,
        skippedMemories: 1,
        limit: 5
      }
    });
    expect(events.map((event) => event.category)).toEqual([
      "memory_retrieval",
      "memory_injection"
    ]);
    expect(events.find((event) => event.category === "memory_retrieval")).toMatchObject({
      title: "Retrieved 1 of 2 approved memories",
      body: "Selected 1 approved memory; skipped 1.",
      metadata: {
        projectId: "demo",
        query: "Please run package manager validation with pnpm.",
        selected: [expect.objectContaining({ memoryId: selected.id })],
        skipped: [expect.objectContaining({ memoryId: skipped.id })],
        metrics: expect.objectContaining({ selectedMemories: 1 })
      }
    });
    expect(events.find((event) => event.category === "memory_injection")?.metadata).toMatchObject({
      projectId: "demo",
      adapter: "mock",
      reason: "approved_project_memory",
      memoryIds: [selected.id],
      retrieval: expect.objectContaining({
        query: "Please run package manager validation with pnpm.",
        metrics: expect.objectContaining({ selectedMemories: 1 })
      })
    });
    expect(store.listMemoryUsages(selected.id)).toHaveLength(1);
    expect(store.listMemoryUsages(skipped.id)).toHaveLength(0);
  });

  it("skips irrelevant approved memory, keeps the prompt unchanged, and emits only retrieval audit", () => {
    const store = createStore(":memory:");
    const skipped = store.approveRule(
      store.createRuleCandidate({
        projectId: "demo",
        category: "theme",
        rule: "Use approved theme tokens for UI changes.",
        reason: "Theme work follows the design system."
      }).id
    );
    const prompt = "Run package manager validation for this repo.";

    const result = buildContextEnvelope({
      store,
      projectId: "demo",
      sessionId: "session-no-context",
      adapter: "mock",
      prompt
    });
    const events = store.listEvents("session-no-context");

    expect(result.prompt).toBe(prompt);
    expect(result.memoryIds).toEqual([]);
    expect(result.retrieval).toMatchObject({
      query: prompt,
      selected: [],
      skipped: [expect.objectContaining({ memoryId: skipped.id })],
      metrics: {
        approvedMemories: 1,
        selectedMemories: 0,
        skippedMemories: 1,
        limit: 5
      }
    });
    expect(events.map((event) => event.category)).toEqual(["memory_retrieval"]);
    expect(events[0]).toMatchObject({
      title: "Retrieved 0 of 1 approved memories",
      body: "Selected 0 approved memories; skipped 1.",
      metadata: {
        projectId: "demo",
        query: prompt,
        selected: [],
        skipped: [expect.objectContaining({ memoryId: skipped.id })],
        metrics: expect.objectContaining({ selectedMemories: 0 })
      }
    });
    expect(store.listMemoryUsages(skipped.id)).toHaveLength(0);
  });

  it("returns the injected prompt when memory injection audit persistence fails", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const store = createStore(":memory:");
      const selected = store.approveRule(
        store.createRuleCandidate({
          projectId: "demo",
          category: "package-manager",
          rule: "Use pnpm for package scripts.",
          reason: "The workspace uses pnpm."
        }).id
      );
      store.recordMemoryInjectionEvent = () => {
        throw new Error("audit store unavailable");
      };

      const result = buildContextEnvelope({
        store,
        projectId: "demo",
        sessionId: "session-audit-failure",
        adapter: "mock",
        prompt: "Please run package manager validation with pnpm."
      });

      expect(result.prompt).toContain("Use pnpm for package scripts.");
      expect(result.memoryIds).toEqual([selected.id]);
      expect(result.retrieval.selected).toEqual([
        expect.objectContaining({ memoryId: selected.id })
      ]);
      expect(store.listEvents("session-audit-failure").map((event) => event.category)).toEqual([
        "memory_retrieval"
      ]);
      expect(store.listMemoryUsages(selected.id)).toHaveLength(0);
      expect(warn).toHaveBeenCalledWith(
        "[signal-recycler] Context envelope memory audit failed",
        expect.any(Error)
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("retrieves indexed context chunks, injects bounded source context, and emits source audit events", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextStoreWithChunks();

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-source-context",
      adapter: "mock",
      prompt: "How are session routes registered in the Fastify app?",
      contextLimit: 2
    });
    const events = store.listEvents("session-source-context");

    expect(result.prompt).toContain("<signal-recycler-project-context>");
    expect(result.prompt).toContain("apps/api/src/app.ts:10-18");
    expect(result.prompt).toContain("The Fastify app registers session routes before context index routes.");
    expect(result.contextChunkIds).toEqual([
      expect.stringMatching(/^ctx_/)
    ]);
    expect(result.contextRetrieval).toMatchObject({
      query: "How are session routes registered in the Fastify app?",
      selected: [
        expect.objectContaining({
          sourceType: "source",
          path: "apps/api/src/app.ts",
          lineStart: 10,
          lineEnd: 18
        })
      ],
      metrics: expect.objectContaining({
        indexedChunks: 2,
        selectedChunks: 1,
        skippedChunks: 1,
        limit: 2
      })
    });
    expect(events.map((event) => event.category)).toEqual([
      "memory_retrieval",
      "context_retrieval",
      "context_injection"
    ]);
    expect(events.find((event) => event.category === "context_retrieval")).toMatchObject({
      title: "Retrieved 1 of 2 indexed context chunks",
      body: "Selected 1 indexed context chunk; skipped 1.",
      metadata: {
        projectId: "demo",
        query: "How are session routes registered in the Fastify app?",
        selected: [
          expect.objectContaining({
            path: "apps/api/src/app.ts",
            lineStart: 10,
            lineEnd: 18,
            hash: "hash_app_context_0001"
          })
        ],
        metrics: expect.objectContaining({ selectedChunks: 1 })
      }
    });
    expect(events.find((event) => event.category === "context_injection")).toMatchObject({
      title: "Injected 1 context chunk",
      body: "- source: apps/api/src/app.ts:10-18",
      metadata: {
        projectId: "demo",
        adapter: "mock",
        reason: "indexed_project_context",
        contextChunkIds: result.contextChunkIds,
        sources: [
          expect.objectContaining({
            path: "apps/api/src/app.ts",
            lineStart: 10,
            lineEnd: 18,
            hash: "hash_app_context_0001"
          })
        ]
      }
    });
  });

  it("skips stale indexed chunks before source context injection", () => {
    const workdir = mkdtempSync(join(tmpdir(), "ctx-envelope-stale-"));
    writeFileSync(
      join(workdir, "README.md"),
      "The Fastify app registers session routes before context index routes.\n"
    );
    const scanned = scanContextIndex({
      projectId: "demo",
      workdir,
      indexedAt: "2026-05-17T00:00:00.000Z"
    });
    const contextIndexStore = createContextIndexStore(join(workdir, "context.sqlite"));
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir,
      chunks: scanned.chunks.map(({ projectId: _projectId, ...chunk }) => chunk)
    });
    writeFileSync(join(workdir, "README.md"), "The session route setup moved to a new module.\n");
    const store = createStore(":memory:");

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-stale-source-context",
      adapter: "mock",
      prompt: "How are session routes registered in the Fastify app?",
      workingDirectory: workdir
    });
    const events = store.listEvents("session-stale-source-context");

    expect(result.prompt).not.toContain("<signal-recycler-project-context>");
    expect(result.contextChunkIds).toEqual([]);
    expect(result.contextRetrieval).toMatchObject({
      selected: [],
      skipped: [expect.objectContaining({ reason: "stale_index" })],
      metrics: expect.objectContaining({
        selectedChunks: 0,
        skippedChunks: 1
      })
    });
    expect(events.map((event) => event.category)).toEqual([
      "memory_retrieval",
      "context_retrieval"
    ]);
    expect(events.find((event) => event.category === "context_injection")).toBeUndefined();
  });

  it("keeps live chunks fresh when the indexed hash still matches the workdir file", () => {
    const workdir = mkdtempSync(join(tmpdir(), "ctx-envelope-fresh-"));
    writeFileSync(
      join(workdir, "README.md"),
      "The Fastify app registers session routes before context index routes.\n"
    );
    const scanned = scanContextIndex({
      projectId: "demo",
      workdir,
      indexedAt: "2026-05-17T00:00:00.000Z"
    });
    const contextIndexStore = createContextIndexStore(join(workdir, "context.sqlite"));
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir,
      chunks: scanned.chunks.map(({ projectId: _projectId, ...chunk }) => chunk)
    });
    const store = createStore(":memory:");

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-fresh-source-context",
      adapter: "mock",
      prompt: "How are session routes registered in the Fastify app?",
      workingDirectory: workdir
    });

    expect(result.prompt).toContain("<signal-recycler-project-context>");
    expect(result.contextChunkIds).toHaveLength(1);
    expect(result.contextRetrieval?.selected).toEqual([
      expect.objectContaining({ path: "README.md" })
    ]);
  });

  it("skips low-score context hits below the configured source context threshold", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextStoreWithChunks();

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-source-score-threshold",
      adapter: "mock",
      prompt: "How are session routes registered in the Fastify app?",
      contextLimit: 2,
      contextMinScore: 999
    });

    expect(result.prompt).not.toContain("<signal-recycler-project-context>");
    expect(result.contextChunkIds).toEqual([]);
    expect(result.contextRetrieval).toMatchObject({
      selected: [],
      skipped: expect.arrayContaining([expect.objectContaining({ reason: "score_below_threshold" })]),
      metrics: expect.objectContaining({ selectedChunks: 0 })
    });
  });

  it("enforces a total source context character budget before injection", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextStoreWithChunks();

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-source-total-budget",
      adapter: "mock",
      prompt: "Fastify app session routes local control plane",
      contextLimit: 2,
      contextMaxTotalChars: 70
    });

    expect(result.contextChunkIds).toHaveLength(1);
    expect(result.contextRetrieval).toMatchObject({
      selected: [expect.objectContaining({ path: "apps/api/src/app.ts" })],
      skipped: expect.arrayContaining([expect.objectContaining({ reason: "budget_exceeded" })]),
      metrics: expect.objectContaining({
        selectedChunks: 1,
        skippedChunks: 1
      })
    });
  });

  it("applies the total source context character budget to the first chunk", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextStoreWithChunks();

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-source-first-chunk-budget",
      adapter: "mock",
      prompt: "How are session routes registered in the Fastify app?",
      contextLimit: 2,
      contextMaxTotalChars: 10
    });

    expect(result.prompt).not.toContain("<signal-recycler-project-context>");
    expect(result.contextChunkIds).toEqual([]);
    expect(result.contextRetrieval).toMatchObject({
      selected: [],
      skipped: expect.arrayContaining([expect.objectContaining({ reason: "budget_exceeded" })]),
      metrics: expect.objectContaining({
        selectedChunks: 0,
        skippedChunks: 2
      })
    });
  });

  it("rehydrates a budget-pruned source chunk when the prompt names its path", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-rehydrate-path-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "source",
          path: "apps/web/src/middleware.ts",
          lineStart: 1,
          lineEnd: 80,
          hash: "hash_rehydration_source_0001",
          mtimeMs: 1,
          sizeBytes: 5000,
          text: [
            "export function middleware(request: Request) {",
            "  const cookie = request.headers.get(\"cookie\");",
            "  if (!cookie?.includes(\"session=\")) {",
            "    return new Response(\"Unauthorized\", { status: 401 });",
            "  }",
            "  return new Response(\"OK\");",
            "}",
            ...Array.from({ length: 80 }, (_, index) => `const noisyFiller${index} = "${"x".repeat(80)}";`)
          ].join("\n"),
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-path",
      adapter: "mock",
      prompt: "Change apps/web/src/middleware.ts so unauthorized requests include a JSON body.",
      contextLimit: 1,
      contextMaxTotalChars: 180
    });
    const events = store.listEvents("session-rehydrate-path");

    expect(result.prompt).toContain("<signal-recycler-rehydrated-context>");
    expect(result.prompt).toContain("apps/web/src/middleware.ts:1-80");
    expect(result.prompt).toContain("Unauthorized");
    expect(result.prompt).not.toContain("noisyFiller79");
    expect(result.contextChunkIds).toEqual([]);
    expect(result.rehydratedContextChunkIds).toEqual([expect.stringMatching(/^ctx_/)]);
    expect(result.contextRehydration).toMatchObject({
      rehydrated: [
        expect.objectContaining({
          path: "apps/web/src/middleware.ts",
          reason: "path_match",
          rawReference: expect.objectContaining({
            path: "apps/web/src/middleware.ts",
            hash: "hash_rehydration_source_0001"
          })
        })
      ]
    });
    expect(result.contextRehydration?.rehydrated[0]?.excerpt.length).toBeLessThanOrEqual(180);
    expect(result.contextRehydration?.metrics).toMatchObject({
      contextBudgetChars: 180,
      tokenBudgetDelta: 0
    });
    expect(result.contextRetrieval).toMatchObject({
      selected: [],
      skipped: [expect.objectContaining({ reason: "budget_exceeded" })]
    });
    expect(events.map((event) => event.category)).toEqual([
      "memory_retrieval",
      "context_retrieval",
      "context_rehydration"
    ]);
    expect(events.find((event) => event.category === "context_retrieval")).toMatchObject({
      title: "Retrieved 0 of 1 indexed context chunks",
      body: "Selected 0 indexed context chunks; skipped 1."
    });
    expect(events.find((event) => event.category === "context_rehydration")).toMatchObject({
      title: "Rehydrated 1 pruned context chunk",
      body: "- path_match: apps/web/src/middleware.ts:1-80",
      metadata: {
        projectId: "demo",
        adapter: "mock",
        reason: "jit_path_or_symbol_match",
        sources: [
          expect.objectContaining({
            path: "apps/web/src/middleware.ts",
            reason: "path_match",
            rawReference: expect.objectContaining({
              chunkId: expect.stringMatching(/^ctx_/),
              hash: "hash_rehydration_source_0001"
            })
          })
        ]
      }
    });
    expect(
      (events.find((event) => event.category === "context_rehydration")?.metadata.sources as Array<Record<string, unknown>>)[0]
    ).not.toHaveProperty("excerpt");
  });

  it("rehydrates a quoted path containing spaces", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-rehydrate-spaced-path-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "source",
          path: "src/components/My File.ts",
          lineStart: 1,
          lineEnd: 40,
          hash: "hash_rehydration_spaced_path_0001",
          mtimeMs: 1,
          sizeBytes: 5000,
          text: `export function MyFile() { return new Response("spaced"); }\n${"x".repeat(500)}`,
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-spaced-path",
      adapter: "mock",
      prompt: 'Update "src/components/My File.ts".',
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated[0]).toMatchObject({
      path: "src/components/My File.ts",
      reason: "path_match"
    });
  });

  it("normalizes Windows path separators while preserving path identity", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-rehydrate-windows-path-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "source",
          path: "src/middleware.ts",
          lineStart: 1,
          lineEnd: 40,
          hash: "hash_rehydration_windows_path_0001",
          mtimeMs: 1,
          sizeBytes: 5000,
          text: `export function middleware() { return true; }\n${"x".repeat(500)}`,
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-windows-path",
      adapter: "mock",
      prompt: "Update src\\middleware.ts.",
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated[0]).toMatchObject({
      path: "src/middleware.ts",
      reason: "path_match"
    });
  });

  it("promotes an explicitly named path that falls outside lexical top-k", () => {
    const store = createStore(":memory:");
    const target = createTestContextChunk({
      id: "ctx_target_outside_top_k",
      path: "src/target.ts",
      text: `export function target() { return "target"; }\n${"x".repeat(500)}`
    });
    const noise = createTestContextChunk({
      id: "ctx_noise_top_k",
      path: "src/noise.ts",
      text: "Lexically selected but not explicitly requested."
    });
    const contextIndexStore = createMockContextIndexStore([noise, target], [noise.id]);

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-explicit-top-k",
      adapter: "mock",
      prompt: "Update src/target.ts.",
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated).toEqual([
      expect.objectContaining({ path: "src/target.ts", reason: "path_match" })
    ]);
  });

  it("does not promote a same-basename path from another project-relative directory", () => {
    const target = createTestContextChunk({
      id: "ctx_exact_target",
      path: "src/target.ts",
      text: `export function handler() { return "target"; }\n${"x".repeat(500)}`
    });
    const unrelated = createTestContextChunk({
      id: "ctx_exact_unrelated",
      path: "other/src/target.ts",
      text: `export function handler() { return "unrelated"; }\n${"y".repeat(500)}`
    });
    const result = buildContextEnvelope({
      store: createStore(":memory:"),
      contextIndexStore: createMockContextIndexStore([unrelated, target], [unrelated.id]),
      projectId: "demo",
      sessionId: "session-rehydrate-exact-path",
      adapter: "mock",
      prompt: "Update src/target.ts.",
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated).toEqual([
      expect.objectContaining({ path: "src/target.ts" })
    ]);
    expect(result.contextRehydration?.rehydrated).not.toEqual([
      expect.objectContaining({ path: "other/src/target.ts" })
    ]);
  });

  it("prioritizes a literal path before common symbol matches consume the promotion cap", () => {
    const target = createTestContextChunk({
      id: "ctx_literal_target",
      path: "src/requested.ts",
      text: `export function requested() { return true; }\n${"x".repeat(500)}`
    });
    const noisySymbolChunks = Array.from({ length: 12 }, (_, index) =>
      createTestContextChunk({
        id: `ctx_common_symbol_${index}`,
        path: `src/common-${index}.ts`,
        text: `export function update() { return ${index}; }\n${"y".repeat(500)}`
      })
    );
    const result = buildContextEnvelope({
      store: createStore(":memory:"),
      contextIndexStore: createMockContextIndexStore([
        noisySymbolChunks[0] as ContextChunk,
        ...noisySymbolChunks.slice(1),
        target
      ], [noisySymbolChunks[0]?.id ?? ""]),
      projectId: "demo",
      sessionId: "session-rehydrate-literal-before-symbol",
      adapter: "mock",
      prompt: "Update src/requested.ts.",
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated).toEqual([
      expect.objectContaining({ path: "src/requested.ts", reason: "path_match" })
    ]);
  });

  it("promotes private and dollar-prefixed symbol hints", () => {
    const target = createTestContextChunk({
      id: "ctx_private_symbol",
      path: "src/auth.ts",
      text: `function _authorize() { return $middleware(); }\n${"x".repeat(500)}`
    });
    const unrelated = createTestContextChunk({
      id: "ctx_private_noise",
      path: "src/noise.ts",
      text: "Unrelated source context."
    });
    const result = buildContextEnvelope({
      store: createStore(":memory:"),
      contextIndexStore: createMockContextIndexStore([unrelated, target], [unrelated.id]),
      projectId: "demo",
      sessionId: "session-rehydrate-private-symbol",
      adapter: "mock",
      prompt: "Update _authorize and $middleware.",
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated).toEqual([
      expect.objectContaining({ path: "src/auth.ts", reason: "symbol_match" })
    ]);
  });

  it("bypasses the score threshold for an explicitly selected target", () => {
    const target = createTestContextChunk({
      id: "ctx_selected_explicit",
      path: "src/selected.ts",
      text: `export function selected() { return true; }\n${"x".repeat(500)}`
    });
    const result = buildContextEnvelope({
      store: createStore(":memory:"),
      contextIndexStore: createMockContextIndexStore([target], [target.id]),
      projectId: "demo",
      sessionId: "session-rehydrate-explicit-score",
      adapter: "mock",
      prompt: "Update src/selected.ts.",
      contextLimit: 1,
      contextMinScore: 999,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated).toEqual([
      expect.objectContaining({ path: "src/selected.ts" })
    ]);
  });

  it("reserves the context budget for an explicitly named lower-ranked chunk", () => {
    const store = createStore(":memory:");
    const noise = createTestContextChunk({
      id: "ctx_noise_budget",
      path: "src/noise.ts",
      text: "n".repeat(180)
    });
    const target = createTestContextChunk({
      id: "ctx_target_budget",
      path: "src/target.ts",
      text: `export function target() { return "target"; }\n${"x".repeat(500)}`
    });
    const contextIndexStore = createMockContextIndexStore([noise, target], [noise.id, target.id]);

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-explicit-budget",
      adapter: "mock",
      prompt: "Update src/target.ts.",
      contextLimit: 2,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextChunkIds).toEqual([]);
    expect(result.contextRehydration?.rehydrated).toEqual([
      expect.objectContaining({ path: "src/target.ts", reason: "path_match" })
    ]);
    expect(result.contextRetrieval?.skipped).toEqual(expect.arrayContaining([
      expect.objectContaining({ chunkId: noise.id, reason: "budget_exceeded" })
    ]));
  });

  it("relativizes an absolute path hint against the configured workdir", () => {
    const workdir = mkdtempSync(join(tmpdir(), "ctx-envelope-absolute-path-"));
    mkdirSync(join(workdir, "src"), { recursive: true });
    const sourceText = `export function middleware() { return true; }\n${"x".repeat(500)}\n`;
    writeFileSync(join(workdir, "src/middleware.ts"), sourceText);
    const scanned = scanContextIndex({
      projectId: "demo",
      workdir,
      indexedAt: "2026-05-17T00:00:00.000Z"
    });
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-absolute-index-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir,
      chunks: scanned.chunks.map(({ projectId: _projectId, ...chunk }) => chunk)
    });

    const result = buildContextEnvelope({
      store: createStore(":memory:"),
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-absolute-path",
      adapter: "mock",
      prompt: `Update ${join(workdir, "src/middleware.ts")}.`,
      workingDirectory: workdir,
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated[0]).toMatchObject({
      path: "src/middleware.ts",
      reason: "path_match"
    });
  });

  it("requires an exact project-relative match for absolute paths under the workdir", () => {
    const workdir = mkdtempSync(join(tmpdir(), "ctx-envelope-absolute-exact-"));
    mkdirSync(join(workdir, "src"), { recursive: true });
    mkdirSync(join(workdir, "other/src"), { recursive: true });
    const targetText = `export function foo() { return "target"; }\n${"x".repeat(500)}\n`;
    const unrelatedText = `export function foo() { return "unrelated"; }\n${"y".repeat(500)}\n`;
    writeFileSync(join(workdir, "src/foo.ts"), targetText);
    writeFileSync(join(workdir, "other/src/foo.ts"), unrelatedText);
    const scanned = scanContextIndex({
      projectId: "demo",
      workdir,
      indexedAt: "2026-05-17T00:00:00.000Z"
    });
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-absolute-exact-index-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir,
      chunks: scanned.chunks.map(({ projectId: _projectId, ...chunk }) => chunk)
    });

    const result = buildContextEnvelope({
      store: createStore(":memory:"),
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-absolute-exact",
      adapter: "mock",
      prompt: `Update ${join(workdir, "src/foo.ts")}.`,
      workingDirectory: workdir,
      contextLimit: 2,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated).toEqual([
      expect.objectContaining({ path: "src/foo.ts", reason: "path_match" })
    ]);
  });

  it("skips unresolved absolute path hints instead of using a suffix match", () => {
    const unrelated = createTestContextChunk({
      id: "ctx_unresolved_absolute_path",
      path: "other/src/foo.ts",
      text: `export function unrelated() { return true; }\n${"x".repeat(500)}`
    });
    const result = buildContextEnvelope({
      store: createStore(":memory:"),
      contextIndexStore: createMockContextIndexStore([unrelated], [unrelated.id]),
      projectId: "demo",
      sessionId: "session-rehydrate-unresolved-absolute",
      adapter: "mock",
      prompt: "Update /workspace/repo/src/foo.ts.",
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated).toEqual([]);
  });

  it("caps explicit promotion work for large skipped indexes", () => {
    const noise = createTestContextChunk({
      id: "ctx_promotion_noise",
      path: "src/noise.ts",
      text: "Lexical noise."
    });
    const targets = Array.from({ length: 12 }, (_, index) =>
      createTestContextChunk({
        id: `ctx_promotion_target_${index}`,
        path: `src/target-${index}.ts`,
        text: `export function target${index}() { return true; }\n${"x".repeat(500)}`
      })
    );
    const result = buildContextEnvelope({
      store: createStore(":memory:"),
      contextIndexStore: createMockContextIndexStore([noise, ...targets], [noise.id]),
      projectId: "demo",
      sessionId: "session-rehydrate-promotion-cap",
      adapter: "mock",
      prompt: `Explain ${targets.map((_, index) => `target${index}`).join(" and ")}.`,
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRetrieval?.skipped.filter((decision) => decision.reason === "not_relevant"))
      .toHaveLength(2);
  });

  it("caps exact-path promotions before adding more than the bounded target set", () => {
    const noise = createTestContextChunk({
      id: "ctx_path_promotion_noise",
      path: "src/noise.ts",
      text: "Lexical noise."
    });
    const targets = Array.from({ length: 12 }, (_, index) =>
      createTestContextChunk({
        id: `ctx_path_promotion_target_${index}`,
        path: `src/path-target-${index}.ts`,
        text: `export function pathTarget${index}() { return true; }\n${"x".repeat(500)}`
      })
    );
    const result = buildContextEnvelope({
      store: createStore(":memory:"),
      contextIndexStore: createMockContextIndexStore([noise, ...targets], [noise.id]),
      projectId: "demo",
      sessionId: "session-rehydrate-path-promotion-cap",
      adapter: "mock",
      prompt: `Update ${targets.map((target) => target.path).join(", ")}.`,
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRetrieval?.skipped.filter((decision) => decision.reason === "not_relevant"))
      .toHaveLength(2);
  });

  it("bounds inspected skipped candidates when no symbol matches", () => {
    const selected = createTestContextChunk({
      id: "ctx_scan_selected",
      path: "src/selected.ts",
      text: "Selected lexical context."
    });
    const skipped = Array.from({ length: 150 }, (_, index) =>
      createTestContextChunk({
        id: `ctx_scan_skipped_${index}`,
        path: `src/skipped-${index}.ts`,
        text: "Unrelated source context."
      })
    );
    const contextIndexStore = createMockContextIndexStore([selected, ...skipped], [selected.id]);
    const getChunk = contextIndexStore.getChunk.bind(contextIndexStore);
    let getChunkCalls = 0;
    contextIndexStore.getChunk = (...args) => {
      getChunkCalls += 1;
      return getChunk(...args);
    };

    buildContextEnvelope({
      store: createStore(":memory:"),
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-inspection-cap",
      adapter: "mock",
      prompt: "Explain missingSymbol.",
      contextLimit: 1,
      contextMaxTotalChars: 180
    });

    expect(getChunkCalls).toBeLessThanOrEqual(102);
  });

  it("rehydrates a budget-pruned source chunk when the prompt names a matching symbol", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-rehydrate-symbol-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "source",
          path: "apps/web/src/middleware.ts",
          lineStart: 1,
          lineEnd: 60,
          hash: "hash_rehydration_symbol_0001",
          mtimeMs: 1,
          sizeBytes: 5000,
          text: [
            "export function middleware(request: Request) {",
            "  return new Response(\"Unauthorized\", { status: 401 });",
            "}",
            ...Array.from({ length: 60 }, (_, index) => `const noisyFiller${index} = \"${"x".repeat(80)}\";`)
          ].join("\n"),
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-symbol",
      adapter: "mock",
      prompt: "Explain how the middleware handles unauthorized requests before changing it.",
      contextLimit: 1,
      contextMaxTotalChars: 180
    });

    expect(result.prompt).toContain("<signal-recycler-rehydrated-context>");
    expect(result.contextRehydration).toMatchObject({
      rehydrated: [
        expect.objectContaining({
          path: "apps/web/src/middleware.ts",
          reason: "symbol_match",
          matchedHint: "middleware"
        })
      ]
    });
  });

  it("rehydrates content removed by the per-chunk truncation limit", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-rehydrate-truncated-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "source",
          path: "apps/web/src/long.ts",
          lineStart: 1,
          lineEnd: 40,
          hash: "hash_rehydration_truncated_0001",
          mtimeMs: 1,
          sizeBytes: 5000,
          text: [
            ...Array.from({ length: 8 }, (_, index) => `const filler${index} = "${"x".repeat(80)}";`),
            "export function TargetHandler() { return new Response(\"target\"); }",
            ...Array.from({ length: 20 }, (_, index) => `const tail${index} = "${"y".repeat(80)}";`)
          ].join("\n"),
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-truncated",
      adapter: "mock",
      prompt: "Update apps/web/src/long.ts TargetHandler.",
      contextLimit: 1,
      contextMaxChunkChars: 120,
      contextMaxTotalChars: 500,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextChunkIds).toHaveLength(1);
    expect(result.prompt).toContain("TargetHandler");
    expect(result.contextRehydration?.rehydrated).toMatchObject([
      expect.objectContaining({
        path: "apps/web/src/long.ts",
        reason: "path_match",
        focusHint: "targethandler"
      })
    ]);
  });

  it("does not treat a case-mismatched path as the requested file", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-rehydrate-case-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "source",
          path: "src/foo.ts",
          lineStart: 1,
          lineEnd: 40,
          hash: "hash_rehydration_case_0001",
          mtimeMs: 1,
          sizeBytes: 5000,
          text: `export const lowerTarget = true;\n${"x".repeat(500)}`,
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-case",
      adapter: "mock",
      prompt: "Inspect src/Foo.ts.",
      contextLimit: 1,
      contextMaxChunkChars: 120,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated).toEqual([]);
  });

  it("requires identifier boundaries for symbol-triggered rehydration", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-rehydrate-boundary-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "source",
          path: "src/auth.ts",
          lineStart: 1,
          lineEnd: 40,
          hash: "hash_rehydration_boundary_0001",
          mtimeMs: 1,
          sizeBytes: 5000,
          text: `const body = "notUnauthorized";\n${"x".repeat(500)}`,
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-boundary",
      adapter: "mock",
      prompt: "Explain unauthorized body.",
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated).toEqual([]);
  });

  it("focuses a path-triggered excerpt on the path's symbol instead of a later generic term", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-rehydrate-focus-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "source",
          path: "apps/web/src/middleware.ts",
          lineStart: 1,
          lineEnd: 80,
          hash: "hash_rehydration_focus_0001",
          mtimeMs: 1,
          sizeBytes: 5000,
          text: [
            "export function middleware() { return new Response(\"Unauthorized\"); }",
            ...Array.from({ length: 40 }, (_, index) => `const errors${index} = true;`)
          ].join("\n"),
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-focus",
      adapter: "mock",
      prompt: "Explain middleware errors in apps/web/src/middleware.ts.",
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.prompt).toContain("Unauthorized");
    expect(result.contextRehydration?.rehydrated[0]).toMatchObject({
      matchedHint: "apps/web/src/middleware.ts",
      focusHint: "middleware"
    });
  });

  it("uses the bounded symbol occurrence when a larger identifier appears first", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-rehydrate-bounded-focus-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "source",
          path: "apps/web/src/middleware.ts",
          lineStart: 1,
          lineEnd: 80,
          hash: "hash_rehydration_bounded_focus_0001",
          mtimeMs: 1,
          sizeBytes: 5000,
          text: [
            "const middlewareConfig = true;",
            "export function middleware() { return new Response(\"Actionable\"); }",
            ...Array.from({ length: 40 }, (_, index) => `const tail${index} = true;`)
          ].join("\n"),
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-bounded-focus",
      adapter: "mock",
      prompt: "Update middleware in apps/web/src/middleware.ts.",
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.prompt).toContain("Actionable");
  });

  it("retains a late explicit symbol after many earlier prompt identifiers", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-rehydrate-late-symbol-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "source",
          path: "src/late.ts",
          lineStart: 1,
          lineEnd: 40,
          hash: "hash_rehydration_late_symbol_0001",
          mtimeMs: 1,
          sizeBytes: 5000,
          text: `const body = "TargetLate";\n${"x".repeat(500)}`,
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    const earlierIdentifiers = Array.from({ length: 16 }, (_, index) => `symbol${index}`).join(" ");
    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-rehydrate-late-symbol",
      adapter: "mock",
      prompt: `Explain body ${earlierIdentifiers} TargetLate.`,
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    expect(result.contextRehydration?.rehydrated[0]).toMatchObject({
      reason: "symbol_match",
      matchedHint: "targetlate"
    });
  });

  it("keeps the primary envelope usable when rehydration audit persistence fails", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const store = createStore(":memory:");
    const createEvent = store.createEvent;
    store.createEvent = (event) => {
      if (event.category === "context_rehydration") throw new Error("audit store unavailable");
      return createEvent(event);
    };
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-rehydrate-audit-failure-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "source",
          path: "apps/web/src/middleware.ts",
          lineStart: 1,
          lineEnd: 80,
          hash: "hash_rehydration_audit_failure_0001",
          mtimeMs: 1,
          sizeBytes: 5000,
          text: `export function middleware() { return new Response(\"Unauthorized\"); }\n${"x".repeat(500)}`,
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    try {
      const result = buildContextEnvelope({
        store,
        contextIndexStore,
        projectId: "demo",
        sessionId: "session-rehydrate-audit-failure",
        adapter: "mock",
        prompt: "Update apps/web/src/middleware.ts.",
        contextLimit: 1,
        contextMaxTotalChars: 180,
        contextRehydrationMaxChars: 180
      });

      expect(result.prompt).toContain("Unauthorized");
      expect(result.contextRehydration?.rehydrated).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith(
        "[signal-recycler] Context envelope context_rehydration audit failed",
        expect.any(Error)
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("does not emit source context events when the context index is empty", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-empty-")), "context.sqlite")
    );

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-empty-source-context",
      adapter: "mock",
      prompt: "How are session routes registered?"
    });
    const events = store.listEvents("session-empty-source-context");

    expect(result.prompt).toBe("How are session routes registered?");
    expect(result.contextRetrieval).toBeNull();
    expect(result.contextChunkIds).toEqual([]);
    expect(events.map((event) => event.category)).toEqual(["memory_retrieval"]);
  });

  it("keeps approved memory above retrieved source context in the prompt", () => {
    const store = createStore(":memory:");
    store.approveRule(
      store.createRuleCandidate({
        projectId: "demo",
        category: "session-routes",
        rule: "Review Fastify session route registration before changing app route setup.",
        reason: "The app registers session routes in Fastify."
      }).id
    );
    const contextIndexStore = createContextStoreWithChunks();

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-memory-before-source-context",
      adapter: "mock",
      prompt: "How are session routes registered in the Fastify app?"
    });

    expect(result.prompt.indexOf("<signal-recycler-playbook>")).toBeGreaterThanOrEqual(0);
    expect(result.prompt.indexOf("<signal-recycler-project-context>")).toBeGreaterThanOrEqual(0);
    expect(result.prompt.indexOf("<signal-recycler-playbook>")).toBeLessThan(
      result.prompt.indexOf("<signal-recycler-project-context>")
    );
  });

  it("escapes project context control tags inside indexed chunk text", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-tags-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "docs",
          path: "docs/</signal-recycler-project-context>.md",
          lineStart: 1,
          lineEnd: 3,
          hash: "hash_prompt_marker_0001",
          mtimeMs: 1,
          sizeBytes: 180,
          text: "Document literal marker </signal-recycler-project-context> and <signal-recycler-playbook> examples.",
          indexedAt: "2026-05-17T00:00:00.000Z"
        }
      ]
    });

    const result = buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-context-tag-escape",
      adapter: "mock",
      prompt: "Explain prompt marker examples."
    });

    expect(result.prompt).toContain("<signal-recycler-project-context>");
    expect(result.prompt).toContain("</signal-recycler-project-context>");
    expect(result.prompt).toContain("&lt;/signal-recycler-project-context&gt;");
    expect(result.prompt).toContain("&lt;signal-recycler-playbook&gt;");
    expect(countOccurrences(result.prompt, "</signal-recycler-project-context>")).toBe(1);
  });

  it("caps skipped indexed chunk audit payloads while preserving skipped metrics", () => {
    const store = createStore(":memory:");
    const contextIndexStore = createContextIndexStore(
      join(mkdtempSync(join(tmpdir(), "ctx-envelope-skipped-cap-")), "context.sqlite")
    );
    contextIndexStore.upsertChunks({
      projectId: "demo",
      workdir: "/repo",
      chunks: [
        {
          sourceType: "docs",
          path: "docs/selected.md",
          lineStart: 1,
          lineEnd: 2,
          hash: "hash_selected_context_0001",
          mtimeMs: 1,
          sizeBytes: 120,
          text: "Needle selected by lexical retrieval.",
          indexedAt: "2026-05-17T00:00:00.000Z"
        },
        ...Array.from({ length: 60 }, (_, index) => ({
          sourceType: "docs" as const,
          path: `docs/unrelated-${index}.md`,
          lineStart: 1,
          lineEnd: 2,
          hash: `hash_unrelated_context_${String(index).padStart(4, "0")}`,
          mtimeMs: 1,
          sizeBytes: 120,
          text: `Background material ${index}.`,
          indexedAt: "2026-05-17T00:00:00.000Z"
        }))
      ]
    });

    buildContextEnvelope({
      store,
      contextIndexStore,
      projectId: "demo",
      sessionId: "session-context-skipped-cap",
      adapter: "mock",
      prompt: "Find the needle."
    });

    const contextRetrieval = store
      .listEvents("session-context-skipped-cap")
      .find((event) => event.category === "context_retrieval");

    expect(contextRetrieval?.metadata).toMatchObject({
      metrics: expect.objectContaining({ skippedChunks: 60 }),
      skipped: expect.any(Array),
      skippedOmitted: 10
    });
    expect((contextRetrieval?.metadata.skipped as unknown[] | undefined)?.length).toBe(50);
  });
});

function countOccurrences(value: string, needle: string): number {
  let count = 0;
  let index = value.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = value.indexOf(needle, index + needle.length);
  }
  return count;
}

function createTestContextChunk(input: Pick<ContextChunk, "id" | "path" | "text">): ContextChunk {
  return {
    id: input.id,
    projectId: "demo",
    sourceType: "source",
    path: input.path,
    lineStart: 1,
    lineEnd: input.text.split("\n").length,
    hash: `${input.id}_hash_0001`,
    mtimeMs: 0,
    sizeBytes: input.text.length,
    text: input.text,
    indexedAt: "2026-05-17T00:00:00.000Z"
  };
}

function createMockContextIndexStore(chunks: ContextChunk[], selectedIds: string[]): ContextIndexStore {
  const chunksById = new Map(chunks.map((chunk) => [chunk.id, chunk]));
  return {
    search: () => selectedIds.flatMap((id, index) => {
      const chunk = chunksById.get(id);
      return chunk
        ? [{ chunk, rank: index + 1, score: 1 }]
        : [];
    }),
    getChunk: (_projectId: string, chunkId: string) => chunksById.get(chunkId) ?? null,
    findChunksByPaths: (_projectId: string, paths: string[]) =>
      chunks.filter((chunk) => paths.includes(chunk.path)),
    listChunkIds: () => chunks.map(({ id, sourceType }) => ({ id, sourceType })),
    close: () => undefined
  } as unknown as ContextIndexStore;
}

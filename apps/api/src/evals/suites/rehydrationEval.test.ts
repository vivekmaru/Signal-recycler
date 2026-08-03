import { afterEach, describe, expect, it, vi } from "vitest";
import { createContextIndexStore, type ContextIndexStore } from "../../services/contextIndexStore.js";
import { runRehydrationEval } from "./rehydrationEval.js";

describe("rehydration eval", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("proves path-triggered JIT rehydration improves fixture success without increasing token budget", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("rehydration eval must not call the network");
      })
    );

    const result = runRehydrationEval();

    expect(result.status).toBe("pass");
    expect(result.cases.map((testCase) => [testCase.id, testCase.status])).toEqual([
      ["rehydration.path-triggered-source-excerpt", "pass"]
    ]);
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "rehydration_task_success_delta", value: 1, unit: "count" }),
        expect.objectContaining({ name: "rehydration_token_budget_delta", value: 0, unit: "tokens" }),
        expect.objectContaining({ name: "rehydration_audit_events", value: 1, unit: "events" })
      ])
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reports zero executed cases as an explicit failed case", () => {
    const result = runRehydrationEval({ cases: [] });

    expect(result.status).toBe("fail");
    expect(result.cases[0]).toMatchObject({
      id: "rehydration.no-cases",
      status: "fail",
      summary: "No rehydration cases were executed"
    });
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "rehydration_executed_cases", value: 0, unit: "cases" })
      ])
    );
  });

  it("reports setup failures and still closes a created store", () => {
    let closed = false;
    const store = {
      upsertChunks() {
        throw new Error("simulated index setup failure");
      },
      close() {
        closed = true;
      }
    } as unknown as ContextIndexStore;

    const result = runRehydrationEval({ storeFactory: () => store });

    expect(result.status).toBe("fail");
    expect(result.cases[0]).toMatchObject({
      id: "rehydration.setup",
      status: "fail",
      summary: "setup_error=simulated index setup failure"
    });
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "rehydration_setup_errors", value: 1, unit: "errors" })
      ])
    );
    expect(closed).toBe(true);
  });

  it("reports envelope execution failures as failed cases and closes the store", () => {
    let closed = false;
    const store = {
      upsertChunks() {},
      close() {
        closed = true;
      }
    } as unknown as ContextIndexStore;

    const result = runRehydrationEval({
      storeFactory: () => store,
      envelopeBuilder: () => {
        throw new Error("simulated envelope failure");
      }
    });

    expect(result.status).toBe("fail");
    expect(result.cases[0]).toMatchObject({
      id: "rehydration.eval",
      status: "fail",
      summary: "eval_error=simulated envelope failure"
    });
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "rehydration_eval_errors", value: 1, unit: "errors" })
      ])
    );
    expect(closed).toBe(true);
  });

  it("reports store close failures as explicit failed cases", () => {
    const store = createContextIndexStore(":memory:");
    const originalClose = store.close.bind(store);
    vi.spyOn(store, "close").mockImplementation(() => {
      originalClose();
      throw new Error("simulated close failure");
    });

    const result = runRehydrationEval({ storeFactory: () => store });

    expect(result.status).toBe("fail");
    expect(result.cases.map((testCase) => testCase.id)).toContain(
      "rehydration.path-triggered-source-excerpt.close"
    );
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "rehydration_close_errors", value: 1, unit: "errors" })
      ])
    );
  });

  it("isolates cases that reuse the same project and path", () => {
    const firstSource = [
      'export function middleware() { return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }); }',
      ...Array.from({ length: 30 }, (_, index) => `const firstFiller${index} = "${"x".repeat(40)}";`)
    ].join("\n");
    const secondSource = [
      'export function middleware() { return new Response("Denied", { status: 403 }); }',
      ...Array.from({ length: 30 }, (_, index) => `const secondFiller${index} = "${"y".repeat(40)}";`)
    ].join("\n");

    const result = runRehydrationEval({
      cases: [
        {
          id: "rehydration.same-path-first",
          title: "First source variant",
          projectId: "shared-project",
          path: "src/middleware.ts",
          prompt: "Update src/middleware.ts.",
          sourceText: firstSource
        },
        {
          id: "rehydration.same-path-second",
          title: "Second source variant",
          projectId: "shared-project",
          path: "src/middleware.ts",
          prompt: "Update src/middleware.ts.",
          sourceText: secondSource
        }
      ]
    });

    expect(result.cases.map((testCase) => [testCase.id, testCase.status])).toEqual([
      ["rehydration.same-path-first", "pass"],
      ["rehydration.same-path-second", "fail"]
    ]);
  });
});

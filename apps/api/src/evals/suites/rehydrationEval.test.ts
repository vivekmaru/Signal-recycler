import { afterEach, describe, expect, it, vi } from "vitest";
import { type ContextIndexStore } from "../../services/contextIndexStore.js";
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
});

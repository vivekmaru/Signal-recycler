import { describe, expect, it, vi } from "vitest";
import { runRehydrationEval } from "./rehydrationEval.js";

describe("rehydration eval", () => {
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
});

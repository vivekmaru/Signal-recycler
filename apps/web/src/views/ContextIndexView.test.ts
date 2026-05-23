import { describe, expect, it } from "vitest";
import { buildContextRetrievalPreviewRequest, isCurrentPreviewSnapshot } from "./ContextIndexView";

describe("ContextIndexView retrieval preview request", () => {
  it("includes selected source type filters", () => {
    expect(buildContextRetrievalPreviewRequest("where is auth middleware", ["source"])).toEqual({
      prompt: "where is auth middleware",
      limit: 5,
      sourceTypes: ["source"]
    });
  });

  it("omits source type filters when none are selected", () => {
    expect(buildContextRetrievalPreviewRequest("where is auth middleware", [])).toEqual({
      prompt: "where is auth middleware",
      limit: 5
    });
  });
});

describe("ContextIndexView retrieval preview snapshot guard", () => {
  it("rejects stale failures after the prompt changes", () => {
    expect(
      isCurrentPreviewSnapshot(
        { requestId: 2, prompt: "where is auth middleware", sourceFilterKey: "source" },
        { requestId: 2, prompt: "where is routing handled", sourceFilterKey: "source" }
      )
    ).toBe(false);
  });

  it("rejects stale failures after source filters change", () => {
    expect(
      isCurrentPreviewSnapshot(
        { requestId: 2, prompt: "where is auth middleware", sourceFilterKey: "source" },
        { requestId: 2, prompt: "where is auth middleware", sourceFilterKey: "docs" }
      )
    ).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { buildContextRetrievalPreviewRequest } from "./ContextIndexView";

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

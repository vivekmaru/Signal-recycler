import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, fetchConfig, exportPlaybook } from "./api";

describe("API error rendering", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses a concise JSON error message for UI rendering and preserves the raw response", async () => {
    const responseBody = JSON.stringify({
      error: "Context index unavailable.",
      debug: "sqlite: unable to open database file at /tmp/signal-recycler/context.db"
    });
    stubFetch(() =>
      new Response(responseBody, {
        status: 500,
        statusText: "Internal Server Error",
        headers: { "content-type": "application/json" }
      })
    );

    await expect(fetchConfig()).rejects.toThrow("Context index unavailable.");

    const error = await rejectedApiError(fetchConfig());
    expect(error.message).toBe("Context index unavailable.");
    expect(error.userMessage).toBe("Context index unavailable.");
    expect(error.debugDetail).toBe(responseBody);
    expect(error.status).toBe(500);
  });

  it("does not render raw plain-text debug responses as the user-facing message", async () => {
    const responseBody = "Error: adapter failed\n    at runSession (/repo/apps/api/src/server.ts:42:12)";
    stubFetch(() =>
      new Response(responseBody, {
        status: 502,
        statusText: "Bad Gateway",
        headers: { "content-type": "text/plain" }
      })
    );

    const error = await rejectedApiError(exportPlaybook());
    expect(error.message).toBe("Request failed with status 502 Bad Gateway.");
    expect(error.debugDetail).toBe(responseBody);
  });
});

function stubFetch(response: () => Response) {
  vi.stubGlobal("fetch", vi.fn(async () => response()));
}

async function rejectedApiError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }

  throw new Error("Expected promise to reject with ApiError.");
}

import { describe, expect, it } from "vitest";
import { ApiError } from "../api";
import { dashboardApiError, dashboardRefreshApiError } from "./apiErrorPresenters";

describe("dashboard API error presentation", () => {
  it("keeps the displayed message concise while preserving ApiError debug detail", async () => {
    const responseBody = JSON.stringify({
      error: "Context index unavailable.",
      debug: "sqlite: unable to open database file at /tmp/signal-recycler/context.db"
    });
    const apiError = await ApiError.fromResponse(
      new Response(responseBody, {
        status: 500,
        statusText: "Internal Server Error",
        headers: { "content-type": "application/json" }
      })
    );

    expect(dashboardApiError(apiError)).toEqual({
      message: "Context index unavailable.",
      debugDetail: responseBody
    });
  });

  it("combines partial refresh messages without putting raw details in the normal error text", async () => {
    const responseBody = "Error: adapter failed\n    at runSession (/repo/apps/api/src/server.ts:42:12)";
    const apiError = await ApiError.fromResponse(
      new Response(responseBody, {
        status: 502,
        statusText: "Bad Gateway",
        headers: { "content-type": "text/plain" }
      })
    );

    const error = dashboardRefreshApiError([{ source: "sessions", error: apiError }]);
    const presented = dashboardApiError(error);

    expect(presented.message).toBe("Dashboard refresh partially failed: sessions: Request failed with status 502 Bad Gateway.");
    expect(presented.message).not.toContain("runSession");
    expect(presented.debugDetail).toContain("sessions:");
    expect(presented.debugDetail).toContain("runSession");
  });

  it("uses source-specific fallback text for non-Error refresh failures", () => {
    const error = dashboardRefreshApiError([
      {
        source: "analytics",
        error: { reason: "missing fixture" }
      }
    ]);
    const presented = dashboardApiError(error);

    expect(presented.message).toBe("Dashboard refresh partially failed: analytics: analytics request failed.");
    expect(presented.message).not.toContain("[object Object]");
  });
});

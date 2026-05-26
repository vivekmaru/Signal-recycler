import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ErrorBanner } from "./App";

describe("ErrorBanner", () => {
  it("renders normal error text without a debug disclosure when no debug detail exists", () => {
    const markup = renderToStaticMarkup(
      <ErrorBanner message="Dashboard refresh partially failed." onDismiss={() => {}} />
    );

    expect(markup).toContain("Dashboard refresh partially failed.");
    expect(markup).not.toContain("Show debug detail");
    expect(markup).not.toContain("<details");
  });

  it("renders ApiError debug detail behind an opt-in disclosure", () => {
    const markup = renderToStaticMarkup(
      <ErrorBanner
        debugDetail="Error: adapter failed&#10;    at runSession (/repo/apps/api/src/server.ts:42:12)"
        message="Request failed with status 502 Bad Gateway."
        onDismiss={() => {}}
      />
    );

    expect(markup).toContain("Request failed with status 502 Bad Gateway.");
    expect(markup).toContain("<details");
    expect(markup).toContain("Show debug detail");
    expect(markup).toContain("runSession");
  });
});

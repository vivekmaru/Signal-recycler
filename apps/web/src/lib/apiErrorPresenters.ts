import { ApiError } from "../api";

export type DashboardApiError = {
  message: string;
  debugDetail: string | null;
};

export type DashboardRefreshFailure = {
  source: string;
  error: unknown;
};

export class DashboardRefreshApiError extends Error {
  readonly debugDetail: string | null;

  constructor(input: DashboardApiError) {
    super(input.message);
    this.name = "DashboardRefreshApiError";
    this.debugDetail = input.debugDetail;
  }
}

export function dashboardApiError(error: unknown, fallback = "Dashboard request failed."): DashboardApiError {
  const message = error instanceof Error ? error.message : fallback;
  return {
    message,
    debugDetail: dashboardDebugDetail(error, message)
  };
}

export function dashboardRefreshApiError(failures: DashboardRefreshFailure[]): DashboardRefreshApiError {
  const presentedFailures = failures.map((failure) => ({
    source: failure.source,
    ...dashboardApiError(failure.error, `${failure.source} request failed.`)
  }));
  const message = `Dashboard refresh partially failed: ${presentedFailures
    .map((failure) => `${failure.source}: ${failure.message}`)
    .join("; ")}`;
  const debugDetail = presentedFailures
    .filter((failure) => failure.debugDetail)
    .map((failure) => `${failure.source}:\n${failure.debugDetail}`)
    .join("\n\n");

  return new DashboardRefreshApiError({
    message,
    debugDetail: debugDetail || null
  });
}

function dashboardDebugDetail(error: unknown, message: string): string | null {
  const debugDetail = debugDetailValue(error);
  if (!debugDetail) return null;

  const trimmedDetail = debugDetail.trim();
  if (!trimmedDetail || trimmedDetail === message.trim()) return null;
  return trimmedDetail;
}

function debugDetailValue(error: unknown): string | null {
  if (error instanceof ApiError) return error.debugDetail;
  if (isRecord(error) && typeof error["debugDetail"] === "string") return error["debugDetail"];
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

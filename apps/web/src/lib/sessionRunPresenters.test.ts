import { describe, expect, it } from "vitest";
import type { MemoryRetrievalResult } from "@signal-recycler/shared";
import {
  buildMemoryPreviewRows,
  compareAdapterSupported,
  runAdapterOptions,
  sessionExecutionArtifactFromEvents
} from "./sessionRunPresenters";

describe("runAdapterOptions", () => {
  it("filters adapters to the API-advertised runtime set", () => {
    expect(runAdapterOptions(["default", "codex_cli"]).map((option) => option.value)).toEqual([
      "default",
      "codex_cli"
    ]);
  });

  it("keeps codex_sdk labeled as a compatibility path", () => {
    expect(runAdapterOptions(["codex_sdk"])).toEqual([
      {
        value: "codex_sdk",
        label: "Codex SDK proxy"
      }
    ]);
  });
});

describe("compareAdapterSupported", () => {
  it("resolves the default adapter before enabling compare", () => {
    expect(compareAdapterSupported("default", "mock")).toBe(true);
    expect(compareAdapterSupported("default", "codex_sdk")).toBe(false);
  });

  it("allows explicit owned-session adapters only", () => {
    expect(compareAdapterSupported("mock", "codex_sdk")).toBe(true);
    expect(compareAdapterSupported("codex_cli", "codex_sdk")).toBe(true);
    expect(compareAdapterSupported("codex_sdk", "mock")).toBe(false);
  });
});

describe("sessionExecutionArtifactFromEvents", () => {
  it("infers legacy adapters only from execution envelope events", () => {
    expect(
      sessionExecutionArtifactFromEvents([
        {
          id: "event_prompt",
          sessionId: "session_1",
          category: "codex_event",
          title: "User prompt",
          body: "Run validation.",
          metadata: {},
          createdAt: "2026-05-22T00:00:00.000Z"
        },
        {
          id: "event_injection",
          sessionId: "session_1",
          category: "memory_injection",
          title: "Injected memory",
          body: "Injected 1 memory.",
          metadata: { adapter: "mock" },
          createdAt: "2026-05-22T00:00:01.000Z"
        },
        {
          id: "event_bookkeeping",
          sessionId: "session_1",
          category: "codex_event",
          title: "Replay created",
          body: "Bookkeeping should not redefine the execution adapter.",
          metadata: { adapter: "codex_cli" },
          createdAt: "2026-05-22T00:00:02.000Z"
        }
      ])
    ).toEqual({ adapter: "mock" });
  });
});

describe("buildMemoryPreviewRows", () => {
  it("summarizes selected and skipped memory decisions for a prompt preview", () => {
    const result = {
      query: "run validation",
      selected: [
        {
          memoryId: "mem_pnpm",
          rank: 1,
          score: 0.42,
          reason: "Matched category \"package-manager\"",
          category: "package-manager",
          memoryType: "command_convention",
          scope: { type: "project", value: null },
          source: { kind: "manual", author: "local-user" }
        }
      ],
      skipped: [{ memoryId: "mem_theme", reason: "not_relevant" }],
      metrics: {
        approvedMemories: 2,
        selectedMemories: 1,
        skippedMemories: 1,
        limit: 5
      }
    } satisfies MemoryRetrievalResult;

    expect(buildMemoryPreviewRows(result)).toEqual({
      metrics: [
        { label: "Selected", value: "1", tone: "blue" },
        { label: "Skipped", value: "1", tone: "neutral" },
        { label: "Approved", value: "2", tone: "green" },
        { label: "Limit", value: "5", tone: "neutral" }
      ],
      selectedRows: [
        {
          id: "mem_pnpm",
          title: "package-manager",
          detail: "command convention",
          reason: "Matched category \"package-manager\"",
          score: "0.42",
          rank: "1"
        }
      ],
      skippedRows: [
        {
          id: "mem_theme",
          reason: "not_relevant"
        }
      ]
    });
  });
});

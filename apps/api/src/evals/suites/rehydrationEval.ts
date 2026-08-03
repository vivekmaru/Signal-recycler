import { createContextIndexStore } from "../../services/contextIndexStore.js";
import { buildContextEnvelope } from "../../services/contextEnvelope.js";
import { createStore } from "../../store.js";
import { metric, suiteResult } from "../report.js";
import { type EvalSuiteResult } from "../types.js";

const projectId = "rehydration-eval";
const prompt = "Update apps/web/src/middleware.ts so unauthorized requests return JSON.";
const sourceText = [
  "export function middleware(request: Request) {",
  "  const cookie = request.headers.get(\"cookie\");",
  "  if (!cookie?.includes(\"session=\")) {",
  "    return new Response(JSON.stringify({ error: \"Unauthorized\" }), { status: 401 });",
  "  }",
  "  return new Response(\"OK\");",
  "}",
  ...Array.from({ length: 80 }, (_, index) => `const noisyFiller${index} = \"${"x".repeat(80)}\";`)
].join("\n");

export function runRehydrationEval(): EvalSuiteResult {
  const contextIndexStore = createContextIndexStore(":memory:");
  contextIndexStore.upsertChunks({
    projectId,
    workdir: "/rehydration-eval",
    chunks: [
      {
        sourceType: "source",
        path: "apps/web/src/middleware.ts",
        lineStart: 1,
        lineEnd: 87,
        hash: "rehydration_eval_middleware_0001",
        mtimeMs: 1,
        sizeBytes: sourceText.length,
        text: sourceText,
        indexedAt: "2026-05-27T00:00:00.000Z"
      }
    ]
  });

  try {
    const baseline = buildContextEnvelope({
      store: createStore(":memory:"),
      contextIndexStore,
      projectId,
      sessionId: "rehydration-eval-baseline",
      adapter: "mock",
      prompt,
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 0
    });
    const withRehydrationStore = createStore(":memory:");
    const rehydrated = buildContextEnvelope({
      store: withRehydrationStore,
      contextIndexStore,
      projectId,
      sessionId: "rehydration-eval-rehydrated",
      adapter: "mock",
      prompt,
      contextLimit: 1,
      contextMaxTotalChars: 180,
      contextRehydrationMaxChars: 180
    });

    const baselineSuccess = baseline.prompt.includes("Unauthorized") ? 1 : 0;
    const rehydratedSuccess = rehydrated.prompt.includes("Unauthorized") ? 1 : 0;
    const taskSuccessDelta = rehydratedSuccess - baselineSuccess;
    const rawSourceTokens = estimateTokens(sourceText);
    const rehydratedPromptTokens = estimateTokens(rehydrated.prompt);
    const tokenBudgetDelta = Math.max(0, rehydratedPromptTokens - rawSourceTokens);
    const auditEvents = withRehydrationStore
      .listEvents("rehydration-eval-rehydrated")
      .filter((event) => event.category === "context_rehydration");
    const packet = rehydrated.contextRehydration?.rehydrated[0];
    const passed =
      taskSuccessDelta === 1 &&
      tokenBudgetDelta === 0 &&
      auditEvents.length === 1 &&
      packet?.rawReference.path === "apps/web/src/middleware.ts" &&
      packet.reason === "path_match";

    return suiteResult({
      id: "rehydration",
      title: "JIT Rehydration",
      cases: [
        {
          id: "rehydration.path-triggered-source-excerpt",
          title: "Path-triggered source excerpt restores the needed context within the raw-source budget",
          status: passed ? "pass" : "fail",
          summary: `task_success_delta=${taskSuccessDelta}, token_budget_delta=${tokenBudgetDelta}, audit_events=${auditEvents.length}`,
          metrics: [
            metric("rehydration_task_success_delta", taskSuccessDelta, "count"),
            metric("rehydration_token_budget_delta", tokenBudgetDelta, "tokens"),
            metric("rehydration_audit_events", auditEvents.length, "events")
          ],
          details: {
            baselineSuccess,
            rehydratedSuccess,
            rawSourceTokens,
            rehydratedPromptTokens,
            rehydrated: rehydrated.contextRehydration,
            auditEvents
          }
        }
      ],
      metrics: [
        metric("rehydration_task_success_delta", taskSuccessDelta, "count"),
        metric("rehydration_token_budget_delta", tokenBudgetDelta, "tokens"),
        metric("rehydration_audit_events", auditEvents.length, "events")
      ]
    });
  } finally {
    contextIndexStore.close();
  }
}

function estimateTokens(value: string): number {
  return Math.max(0, Math.round(value.length / 4));
}

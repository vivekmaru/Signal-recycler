import { createContextIndexStore, type ContextIndexStore } from "../../services/contextIndexStore.js";
import { buildContextEnvelope } from "../../services/contextEnvelope.js";
import { createStore } from "../../store.js";
import { metric, suiteResult } from "../report.js";
import { type EvalCaseResult, type EvalSuiteResult } from "../types.js";

type RehydrationEvalCase = {
  id: string;
  title: string;
  projectId: string;
  path: string;
  prompt: string;
  sourceText: string;
};

type RunRehydrationEvalInput = {
  cases?: RehydrationEvalCase[];
  storeFactory?: (path: string) => ContextIndexStore;
  envelopeBuilder?: typeof buildContextEnvelope;
};

const CONTEXT_BUDGET_CHARS = 180;
const projectId = "rehydration-eval";
const path = "apps/web/src/middleware.ts";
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

const defaultCases: RehydrationEvalCase[] = [
  {
    id: "rehydration.path-triggered-source-excerpt",
    title: "Path-triggered source excerpt restores the needed context within a fixed budget",
    projectId,
    path,
    prompt,
    sourceText
  }
];

export function runRehydrationEval(input: RunRehydrationEvalInput = {}): EvalSuiteResult {
  const activeCases = input.cases ?? defaultCases;
  if (activeCases.length === 0) {
    return suiteResult({
      id: "rehydration",
      title: "JIT Rehydration",
      cases: [
        failedCase(
          "rehydration.no-cases",
          "Rehydration fixture execution",
          "No rehydration cases were executed",
          { executedCases: 0 }
        )
      ],
      metrics: [metric("rehydration_executed_cases", 0, "cases")]
    });
  }

  const envelopeBuilder = input.envelopeBuilder ?? buildContextEnvelope;
  const factory = input.storeFactory ?? createContextIndexStore;
  const cases: EvalCaseResult[] = [];
  const errorMetrics = [];

  for (const testCase of activeCases) {
    let contextIndexStore: ContextIndexStore | undefined;
    let phase: "setup" | "eval" = "setup";
    try {
      contextIndexStore = factory(":memory:");
      contextIndexStore.upsertChunks({
        projectId: testCase.projectId,
        workdir: "/rehydration-eval",
        chunks: [
          {
            sourceType: "source",
            path: testCase.path,
            lineStart: 1,
            lineEnd: testCase.sourceText.split("\n").length,
            hash: `rehydration_eval_${testCase.id}`,
            mtimeMs: 1,
            sizeBytes: testCase.sourceText.length,
            text: testCase.sourceText,
            indexedAt: "2026-05-27T00:00:00.000Z"
          }
        ]
      });
      phase = "eval";
      cases.push(runRehydrationCase(testCase, contextIndexStore, envelopeBuilder));
    } catch (error) {
      const failureId = activeCases.length === 1 ? `rehydration.${phase}` : `${testCase.id}.${phase}`;
      cases.push(
        failedCase(
          failureId,
          phase === "setup" ? "Rehydration eval setup" : "Rehydration eval execution",
          `${phase}_error=${errorSummary(error)}`,
          { error: errorDetails(error) }
        )
      );
      errorMetrics.push(metric(`rehydration_${phase}_errors`, 1, "errors"));
    } finally {
      if (contextIndexStore) {
        try {
          contextIndexStore.close();
        } catch (error) {
          cases.push(
            failedCase(
              `${testCase.id}.close`,
              "Rehydration eval store close",
              `close_error=${errorSummary(error)}`,
              { error: errorDetails(error) }
            )
          );
          errorMetrics.push(metric("rehydration_close_errors", 1, "errors"));
        }
      }
    }
  }

  return suiteResult({
    id: "rehydration",
    title: "JIT Rehydration",
    cases,
    metrics: [...aggregateMetrics(cases), ...errorMetrics]
  });
}

function runRehydrationCase(
  testCase: RehydrationEvalCase,
  contextIndexStore: ContextIndexStore,
  envelopeBuilder: typeof buildContextEnvelope
): EvalCaseResult {
  const baselineStore = createStore(":memory:");
  const withRehydrationStore = createStore(":memory:");
  try {
    const baseline = envelopeBuilder({
      store: baselineStore,
      contextIndexStore,
      projectId: testCase.projectId,
      sessionId: `${testCase.id}-baseline`,
      adapter: "mock",
      prompt: testCase.prompt,
      contextLimit: 1,
      contextMaxTotalChars: CONTEXT_BUDGET_CHARS,
      contextRehydrationMaxChars: 0
    });
    const rehydrated = envelopeBuilder({
      store: withRehydrationStore,
      contextIndexStore,
      projectId: testCase.projectId,
      sessionId: `${testCase.id}-rehydrated`,
      adapter: "mock",
      prompt: testCase.prompt,
      contextLimit: 1,
      contextMaxTotalChars: CONTEXT_BUDGET_CHARS,
      contextRehydrationMaxChars: CONTEXT_BUDGET_CHARS
    });

    const baselineOutput = simulateMiddlewareTask(baseline.prompt, testCase.path);
    const rehydratedOutput = simulateMiddlewareTask(rehydrated.prompt, testCase.path);
    const expectedOutput = JSON.stringify({ path: testCase.path, status: 401, response: "json" });
    const baselineSuccess = baselineOutput === expectedOutput ? 1 : 0;
    const rehydratedSuccess = rehydratedOutput === expectedOutput ? 1 : 0;
    const taskSuccessDelta = rehydratedSuccess - baselineSuccess;
    const baselineMetrics = baseline.contextRehydration?.metrics;
    const rehydratedMetrics = rehydrated.contextRehydration?.metrics;
    const contextBudgetTokens = estimateTokensFromChars(CONTEXT_BUDGET_CHARS);
    const baselineContextTokens = estimateTokensFromChars(baselineMetrics?.contextChars ?? 0);
    const rehydratedContextTokens = estimateTokensFromChars(rehydratedMetrics?.contextChars ?? 0);
    const tokenBudgetDelta = Math.max(0, rehydratedContextTokens - contextBudgetTokens);
    const budgetWithinLimit =
      baselineContextTokens <= contextBudgetTokens && rehydratedContextTokens <= contextBudgetTokens;
    const auditEvents = withRehydrationStore
      .listEvents(`${testCase.id}-rehydrated`)
      .filter((event) => event.category === "context_rehydration");
    const packet = rehydrated.contextRehydration?.rehydrated[0];
    const packetPath = packet?.rawReference.path === testCase.path;
    const packetReason = packet?.reason === "path_match";
    const passed =
      taskSuccessDelta === 1 &&
      budgetWithinLimit &&
      tokenBudgetDelta === 0 &&
      auditEvents.length === 1 &&
      packetPath &&
      packetReason;

    return {
      id: testCase.id,
      title: testCase.title,
      status: passed ? "pass" : "fail",
      summary: [
        `task_success_delta=${taskSuccessDelta}`,
        `baseline_context_tokens=${baselineContextTokens}`,
        `rehydrated_context_tokens=${rehydratedContextTokens}`,
        `context_budget_tokens=${contextBudgetTokens}`,
        `budget_within_limit=${budgetWithinLimit}`,
        `token_budget_delta=${tokenBudgetDelta}`,
        `audit_events=${auditEvents.length}`,
        `packet_path=${packetPath}`,
        `packet_reason=${packetReason}`
      ].join(", "),
      metrics: [
        metric("rehydration_task_success_delta", taskSuccessDelta, "count"),
        metric("rehydration_token_budget_delta", tokenBudgetDelta, "tokens"),
        metric("rehydration_audit_events", auditEvents.length, "events")
      ],
      details: {
        baselineOutput,
        rehydratedOutput,
        baselineContextTokens,
        rehydratedContextTokens,
        contextBudgetTokens,
        budgetWithinLimit,
        rehydrated: rehydrated.contextRehydration,
        auditEvents,
        packetChecks: { path: packetPath, reason: packetReason }
      }
    };
  } finally {
    baselineStore.close();
    withRehydrationStore.close();
  }
}

function aggregateMetrics(cases: EvalCaseResult[]) {
  return [
    metric(
      "rehydration_task_success_delta",
      sumCaseMetric(cases, "rehydration_task_success_delta"),
      "count"
    ),
    metric(
      "rehydration_token_budget_delta",
      Math.max(...cases.map((testCase) => caseMetric(testCase, "rehydration_token_budget_delta"))),
      "tokens"
    ),
    metric("rehydration_audit_events", sumCaseMetric(cases, "rehydration_audit_events"), "events")
  ];
}

function simulateMiddlewareTask(promptText: string, sourcePath: string): string {
  const hasCompleteUnauthorizedResponse =
    promptText.includes('return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });');
  return hasCompleteUnauthorizedResponse
    ? JSON.stringify({ path: sourcePath, status: 401, response: "json" })
    : "insufficient-context";
}

function estimateTokensFromChars(chars: number): number {
  return Math.max(0, Math.round(chars / 4));
}

function caseMetric(testCase: EvalCaseResult, name: string): number {
  return Number(testCase.metrics?.find((item) => item.name === name)?.value ?? 0);
}

function sumCaseMetric(cases: EvalCaseResult[], name: string): number {
  return cases.reduce((total, testCase) => total + caseMetric(testCase, name), 0);
}

function failedCase(id: string, title: string, summary: string, details: Record<string, unknown>): EvalCaseResult {
  return { id, title, status: "fail", summary, details };
}

function errorSummary(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorDetails(error: unknown): { message: string; name: string } {
  return {
    message: errorSummary(error),
    name: error instanceof Error ? error.name : "UnknownError"
  };
}

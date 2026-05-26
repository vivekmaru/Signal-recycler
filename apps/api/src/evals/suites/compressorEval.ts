import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compressHistory } from "../../compressor.js";
import { metric, suiteResult } from "../report.js";
import { type EvalCaseResult, type EvalSuiteResult } from "../types.js";

type CompressionCase = {
  id: string;
  title: string;
  command: string;
  inputType: string;
  output: string;
  shouldCompress: boolean;
  retainedNeedles: string[];
  minReductionRatio: number;
  maxLatencyMs: number;
  fixturePath?: string;
};

type OutputPart = {
  text: string;
  repeat?: number;
};

type CompressionFixture = Partial<CompressionCase> & {
  outputParts?: unknown;
};

type RunCompressorEvalInput = {
  fixtureRoot?: string;
  cases?: CompressionCase[];
};

type LoadedCompressionCases = {
  cases: CompressionCase[];
  failures: EvalCaseResult[];
};

const defaultFixtureRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../../fixtures/compressor-outputs"
);

const PHASE_6_TARGET_REDUCTION_RATIO = 0.7;
const PHASE_6_TARGET_GOLD_RETENTION_RATIO = 0.95;
const PHASE_6_TARGET_P95_LATENCY_MS = 20;

export function runCompressorEval(input: RunCompressorEvalInput = {}): EvalSuiteResult {
  const loaded =
    input.cases === undefined
      ? loadCompressionCases(input.fixtureRoot ?? defaultFixtureRoot)
      : { cases: input.cases, failures: [] };

  const results: EvalCaseResult[] = loaded.cases.map((testCase) => {
    const beforeChars = testCase.output.length;
    const startedAt = performance.now();
    const result = compressHistory([{ type: testCase.inputType, output: testCase.output }]);
    const latencyMs = Number((performance.now() - startedAt).toFixed(3));
    const compressedOutput = String((result.items[0] as { output: string }).output);
    const afterChars = compressedOutput.length;
    const reductionRatio = beforeChars === 0 ? 0 : (beforeChars - afterChars) / beforeChars;
    const missingNeedles = testCase.retainedNeedles.filter(
      (needle) => !compressedOutput.includes(needle)
    );
    const retainedNeedles = testCase.retainedNeedles.length - missingNeedles.length;
    const goldRetentionRatio =
      testCase.retainedNeedles.length === 0
        ? 1
        : retainedNeedles / testCase.retainedNeedles.length;
    const compressionExpectationMet = testCase.shouldCompress
      ? result.compressions === 1 && reductionRatio >= testCase.minReductionRatio
      : result.compressions === 0;
    const latencyExpectationMet = latencyMs <= testCase.maxLatencyMs;
    const status =
      goldRetentionRatio === 1 && compressionExpectationMet && latencyExpectationMet
        ? "pass"
        : "fail";

    return {
      id: `compressor.${testCase.id}`,
      title: testCase.title,
      status,
      summary:
        status === "pass"
          ? `retained ${retainedNeedles}/${testCase.retainedNeedles.length} gold line(s), reduction ${Math.round(reductionRatio * 100)}%, latency ${latencyMs}ms`
          : `retention=${goldRetentionRatio}, compressions=${result.compressions}, reduction=${Math.round(reductionRatio * 100)}%, latency=${latencyMs}ms`,
      metrics: [
        metric("chars_before", beforeChars, "chars"),
        metric("chars_after", afterChars, "chars"),
        metric("compression_reduction_ratio", Number(reductionRatio.toFixed(3)), "ratio"),
        metric("compressor_gold_retention_ratio", Number(goldRetentionRatio.toFixed(3)), "ratio"),
        metric("compressor_latency_ms", latencyMs, "ms"),
        metric("tokens_saved", result.tokensRemoved, "tokens")
      ],
      details: {
        command: testCase.command,
        inputType: testCase.inputType,
        fixturePath: testCase.fixturePath,
        retainedNeedles: testCase.retainedNeedles,
        missingNeedles,
        shouldCompress: testCase.shouldCompress,
        minReductionRatio: testCase.minReductionRatio,
        maxLatencyMs: testCase.maxLatencyMs,
        charsRemoved: result.charsRemoved
      }
    };
  });
  results.unshift(...loaded.failures);

  const executedResults = results.filter((testCase) => testCase.metrics !== undefined);
  const compressionExpectedResults = executedResults.filter(
    (testCase) => (testCase.details as { shouldCompress?: unknown } | undefined)?.shouldCompress === true
  );

  const totalTokensSaved = executedResults.reduce(
    (sum, testCase) =>
      sum + Number(testCase.metrics?.find((item) => item.name === "tokens_saved")?.value ?? 0),
    0
  );
  const reductionRatios = compressionExpectedResults.map((testCase) =>
    Number(testCase.metrics?.find((item) => item.name === "compression_reduction_ratio")?.value ?? 0)
  );
  const retentionRatios = executedResults.map((testCase) =>
    Number(
      testCase.metrics?.find((item) => item.name === "compressor_gold_retention_ratio")?.value ?? 0
    )
  );
  const latencies = executedResults.map((testCase) =>
    Number(testCase.metrics?.find((item) => item.name === "compressor_latency_ms")?.value ?? 0)
  );

  return suiteResult({
    id: "compressor",
    title: "Compression Retention",
    cases: results,
    metrics: [
      metric("tokens_saved_by_compression", totalTokensSaved, "tokens"),
      metric("compressor_reduction_ratio_avg", average(reductionRatios), "ratio"),
      metric("compressor_gold_retention_ratio_avg", average(retentionRatios), "ratio"),
      metric("compressor_p95_latency_ms", percentile(latencies, 0.95), "ms"),
      metric("compressor_target_reduction_ratio", PHASE_6_TARGET_REDUCTION_RATIO, "ratio"),
      metric(
        "compressor_target_gold_retention_ratio",
        PHASE_6_TARGET_GOLD_RETENTION_RATIO,
        "ratio"
      ),
      metric("compressor_target_p95_latency_ms", PHASE_6_TARGET_P95_LATENCY_MS, "ms")
    ]
  });
}

function loadCompressionCases(fixtureRoot: string): LoadedCompressionCases {
  if (!existsSync(fixtureRoot)) {
    return {
      cases: [],
      failures: [
        fixtureLoadFailure(
          "compressor.fixture-root-missing",
          "Compressor fixture directory missing",
          `Fixture directory does not exist: ${fixtureRoot}`,
          { fixtureRoot }
        )
      ]
    };
  }

  let files: string[];
  try {
    files = readdirSync(fixtureRoot)
      .filter((file) => file.endsWith(".json"))
      .sort();
  } catch (error) {
    return {
      cases: [],
      failures: [
        fixtureLoadFailure(
          "compressor.fixture-root-unreadable",
          "Compressor fixture directory unreadable",
          `Fixture directory cannot be read: ${fixtureRoot}`,
          { fixtureRoot, error: errorMessage(error) }
        )
      ]
    };
  }

  if (files.length === 0) {
    return {
      cases: [],
      failures: [
        fixtureLoadFailure(
          "compressor.fixture-root-empty",
          "No compressor fixture files discovered",
          `No *.json fixtures found in: ${fixtureRoot}`,
          { fixtureRoot }
        )
      ]
    };
  }

  const cases: CompressionCase[] = [];
  const failures: EvalCaseResult[] = [];

  for (const file of files) {
    const fixturePath = join(fixtureRoot, file);
    try {
      const parsed = JSON.parse(readFileSync(fixturePath, "utf8")) as CompressionFixture;
      cases.push(normalizeCase(parsed, fixturePath));
    } catch (error) {
      failures.push(
        fixtureLoadFailure(
          `compressor.fixture-load.${file}`,
          `Compressor fixture load failed: ${file}`,
          `Could not load compressor fixture ${fixturePath}: ${errorMessage(error)}`,
          { fixturePath, error: errorMessage(error) }
        )
      );
    }
  }

  return { cases, failures };
}

function normalizeCase(input: CompressionFixture, fixturePath: string): CompressionCase {
  if (
    typeof input.id !== "string" ||
    typeof input.title !== "string" ||
    typeof input.command !== "string" ||
    typeof input.inputType !== "string" ||
    typeof input.shouldCompress !== "boolean" ||
    !Array.isArray(input.retainedNeedles) ||
    typeof input.minReductionRatio !== "number" ||
    typeof input.maxLatencyMs !== "number"
  ) {
    throw new Error(`Invalid compressor fixture: ${fixturePath}`);
  }
  if (input.minReductionRatio < 0 || input.minReductionRatio > 1) {
    throw new Error(`Invalid minReductionRatio in compressor fixture: ${fixturePath}`);
  }
  if (input.maxLatencyMs <= 0) {
    throw new Error(`Invalid maxLatencyMs in compressor fixture: ${fixturePath}`);
  }
  const output = typeof input.output === "string" ? input.output : renderOutputParts(input.outputParts);
  if (typeof output !== "string") {
    throw new Error(`Invalid compressor fixture output: ${fixturePath}`);
  }
  return {
    id: input.id,
    title: input.title,
    command: input.command,
    inputType: input.inputType,
    output,
    shouldCompress: input.shouldCompress,
    retainedNeedles: input.retainedNeedles.map(String),
    minReductionRatio: input.minReductionRatio,
    maxLatencyMs: input.maxLatencyMs,
    fixturePath
  };
}

function renderOutputParts(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const parts = value as Partial<OutputPart>[];
  if (
    parts.some(
      (part) =>
        typeof part.text !== "string" ||
        (part.repeat !== undefined && (!Number.isInteger(part.repeat) || part.repeat < 1))
    )
  ) {
    return null;
  }
  return parts.map((part) => part.text!.repeat(part.repeat ?? 1)).join("");
}

function fixtureLoadFailure(
  id: string,
  title: string,
  summary: string,
  details: Record<string, unknown>
): EvalCaseResult {
  return {
    id,
    title,
    status: "fail",
    summary,
    details
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3));
}

function percentile(values: number[], percentileValue: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * percentileValue) - 1);
  return Number(sorted[index]!.toFixed(3));
}

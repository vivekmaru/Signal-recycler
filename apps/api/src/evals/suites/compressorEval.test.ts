import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCompressorEval } from "./compressorEval.js";

describe("compressor eval", () => {
  it("loads fixture files and reports phase 6 proof metrics", () => {
    const fixtureRoot = makeFixtureRoot("signal-recycler-compressor-eval-proof-");
    writeFixture(fixtureRoot, "vitest-proof.json", {
      id: "fixture.vitest-proof",
      title: "Vitest proof fixture",
      command: "pnpm test",
      inputType: "shell_call_output",
      output: [
        "RUN v4.1.5",
        ".".repeat(1900),
        "FAIL src/example.test.ts > keeps the failure",
        "AssertionError: expected true to be false"
      ].join("\n"),
      shouldCompress: true,
      retainedNeedles: [
        "FAIL src/example.test.ts > keeps the failure",
        "AssertionError: expected true to be false"
      ],
      minReductionRatio: 0.4,
      maxLatencyMs: 20
    });

    const result = runCompressorEval({ fixtureRoot });

    expect(result.status).toBe("pass");
    expect(result.cases[0]).toMatchObject({
      id: "compressor.fixture.vitest-proof",
      status: "pass",
      details: {
        command: "pnpm test",
        retainedNeedles: [
          "FAIL src/example.test.ts > keeps the failure",
          "AssertionError: expected true to be false"
        ],
        fixturePath: expect.stringContaining("vitest-proof.json")
      }
    });
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "compressor_reduction_ratio_avg",
          value: expect.any(Number),
          unit: "ratio"
        }),
        expect.objectContaining({
          name: "compressor_gold_retention_ratio_avg",
          value: 1,
          unit: "ratio"
        }),
        expect.objectContaining({
          name: "compressor_p95_latency_ms",
          value: expect.any(Number),
          unit: "ms"
        })
      ])
    );
  });

  it("fails reviewably when a fixture gold line is not retained", () => {
    const fixtureRoot = makeFixtureRoot("signal-recycler-compressor-eval-loss-");
    writeFixture(fixtureRoot, "gold-loss.json", {
      id: "fixture.gold-loss",
      title: "Gold line loss fixture",
      command: "pnpm test",
      inputType: "shell_call_output",
      output: [
        "RUN v4.1.5",
        ".".repeat(1000),
        "FAIL src/middle.test.ts > visible failure",
        ".".repeat(1000),
        "AssertionError: tail failure stays visible"
      ].join("\n"),
      shouldCompress: true,
      retainedNeedles: [
        "FAIL src/middle.test.ts > visible failure",
        "Missing impossible gold line"
      ],
      minReductionRatio: 0.4,
      maxLatencyMs: 20
    });

    const result = runCompressorEval({ fixtureRoot });

    expect(result.status).toBe("fail");
    expect(result.cases[0]).toMatchObject({
      id: "compressor.fixture.gold-loss",
      status: "fail",
      details: {
        retainedNeedles: [
          "FAIL src/middle.test.ts > visible failure",
          "Missing impossible gold line"
        ],
        missingNeedles: ["Missing impossible gold line"]
      }
    });
  });

  it("keeps the default compressor suite tied to phase 6 thresholds", () => {
    const result = runCompressorEval();

    expect(result.status).toBe("pass");
    expect(result.cases.map((testCase) => testCase.id)).toEqual(
      expect.arrayContaining([
        "compressor.vitest-tail-error",
        "compressor.zero-errors",
        "compressor.vitest-middle-failure",
        "compressor.pnpm-recursive-test-failure",
        "compressor.tsc-diagnostic-only-real-output"
      ])
    );
    expect(
      result.metrics?.find((metric) => metric.name === "compressor_reduction_ratio_avg")?.value
    ).toBeGreaterThanOrEqual(0.7);
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "compressor_target_reduction_ratio", value: 0.7 }),
        expect.objectContaining({ name: "compressor_target_gold_retention_ratio", value: 0.95 }),
        expect.objectContaining({ name: "compressor_target_p95_latency_ms", value: 20 })
      ])
    );
  });

  it("fails reviewably when the fixture directory is missing", () => {
    const existingRoot = makeFixtureRoot("signal-recycler-compressor-eval-missing-parent-");
    const fixtureRoot = join(existingRoot, "missing-fixtures");

    const result = runCompressorEval({ fixtureRoot });

    expect(result.status).toBe("fail");
    expect(result.cases[0]).toMatchObject({
      id: "compressor.fixture-root-missing",
      status: "fail",
      details: {
        fixtureRoot
      }
    });
  });

  it("fails reviewably when no JSON fixtures are discovered", () => {
    const fixtureRoot = makeFixtureRoot("signal-recycler-compressor-eval-empty-");
    writeFileSync(join(fixtureRoot, "README.md"), "fixture notes only\n", "utf8");

    const result = runCompressorEval({ fixtureRoot });

    expect(result.status).toBe("fail");
    expect(result.cases[0]).toMatchObject({
      id: "compressor.fixture-root-empty",
      status: "fail",
      details: {
        fixtureRoot
      }
    });
  });

  it("fails reviewably when a fixture cannot be parsed", () => {
    const fixtureRoot = makeFixtureRoot("signal-recycler-compressor-eval-invalid-");
    writeFileSync(join(fixtureRoot, "broken.json"), "{ definitely not json\n", "utf8");

    const result = runCompressorEval({ fixtureRoot });

    expect(result.status).toBe("fail");
    expect(result.cases[0]).toMatchObject({
      id: "compressor.fixture-load.broken.json",
      status: "fail",
      details: {
        fixturePath: expect.stringContaining("broken.json"),
        error: expect.any(String)
      }
    });
  });

  it("fails reviewably when fixture thresholds are outside supported bounds", () => {
    const fixtureRoot = makeFixtureRoot("signal-recycler-compressor-eval-invalid-thresholds-");
    writeFixture(fixtureRoot, "invalid-thresholds.json", {
      id: "fixture.invalid-thresholds",
      title: "Invalid threshold fixture",
      command: "pnpm test",
      inputType: "shell_call_output",
      output: "RUN v4.1.5\nFAIL src/example.test.ts > invalid thresholds",
      shouldCompress: true,
      retainedNeedles: ["FAIL src/example.test.ts"],
      minReductionRatio: 2,
      maxLatencyMs: 0
    });

    const result = runCompressorEval({ fixtureRoot });

    expect(result.status).toBe("fail");
    expect(result.cases[0]).toMatchObject({
      id: "compressor.fixture-load.invalid-thresholds.json",
      status: "fail",
      details: {
        fixturePath: expect.stringContaining("invalid-thresholds.json"),
        error: expect.stringContaining("Invalid minReductionRatio")
      }
    });
  });

  it("excludes fixture-load failures from compressor performance aggregates", () => {
    const fixtureRoot = makeFixtureRoot("signal-recycler-compressor-eval-partial-");
    writeFileSync(join(fixtureRoot, "broken.json"), "{ definitely not json\n", "utf8");
    writeFixture(fixtureRoot, "valid.json", {
      id: "fixture.valid",
      title: "Valid fixture",
      command: "pnpm test",
      inputType: "shell_call_output",
      output: [
        "RUN v4.1.5",
        ".".repeat(1900),
        "FAIL src/example.test.ts > keeps the failure",
        "AssertionError: expected true to be false"
      ].join("\n"),
      shouldCompress: true,
      retainedNeedles: [
        "FAIL src/example.test.ts > keeps the failure",
        "AssertionError: expected true to be false"
      ],
      minReductionRatio: 0.4,
      maxLatencyMs: 20
    });

    const result = runCompressorEval({ fixtureRoot });
    const validCase = result.cases.find((testCase) => testCase.id === "compressor.fixture.valid");
    const validReduction = validCase?.metrics?.find(
      (item) => item.name === "compression_reduction_ratio"
    )?.value;

    expect(result.status).toBe("fail");
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "compressor_reduction_ratio_avg",
          value: validReduction
        }),
        expect.objectContaining({
          name: "compressor_gold_retention_ratio_avg",
          value: 1
        })
      ])
    );
  });

  it("includes a passing TypeScript diagnostics retention case", () => {
    const fixtureRoot = makeFixtureRoot("signal-recycler-compressor-eval-tsc-");
    writeFixture(fixtureRoot, "tsc-diagnostics.json", {
      id: "tsc-diagnostics",
      title: "TypeScript diagnostics retention fixture",
      command: "pnpm --filter @signal-recycler/api type-check",
      inputType: "shell_call_output",
      outputParts: [
        {
          text: "src/components/CheckoutPanel.tsx(42,25): error TS2322: Type 'number' is not assignable to type 'string'.\n"
        },
        {
          text: [
            "src/components/CheckoutPanel.tsx",
            "  41 | export function CheckoutPanel() {",
            "  42 |   const total: string = calculateTotal(cart);",
            "     |                         ^",
            "  43 |   return <span>{total}</span>;",
            "  44 | }",
            "",
            "src/components/CheckoutPanel.tsx",
            "  58 | const amount: number = cents.toFixed(2);",
            "     |       ^",
            "  59 | send(amount);",
            "",
            "src/server/orders.ts",
            "  12 | import { missingOrder } from './fixtures';",
            "     |          ^",
            "  13 | export const order = missingOrder;",
            ""
          ].join("\n"),
          repeat: 80
        },
        {
          text: "src/components/CheckoutPanel.tsx(58,15): error TS2322: Type 'string' is not assignable to type 'number'.\nsrc/server/orders.ts(12,10): error TS2305: Module '\"./fixtures\"' has no exported member 'missingOrder'.\nFound 3 errors in 2 files.\n"
        }
      ],
      shouldCompress: true,
      retainedNeedles: [
        "src/components/CheckoutPanel.tsx(42,25): error TS2322",
        "src/components/CheckoutPanel.tsx(58,15): error TS2322",
        "src/server/orders.ts(12,10): error TS2305",
        "Found 3 errors in 2 files."
      ],
      minReductionRatio: 0.8,
      maxLatencyMs: 20
    });

    const result = runCompressorEval({ fixtureRoot });
    const tscCase = result.cases.find((testCase) => testCase.id === "compressor.tsc-diagnostics");

    expect(tscCase).toBeDefined();
    expect(tscCase?.status).toBe("pass");
    expect(tscCase?.details).toMatchObject({
      retainedNeedles: expect.arrayContaining([
        "src/components/CheckoutPanel.tsx(42,25): error TS2322",
        "src/server/orders.ts(12,10): error TS2305",
        "Found 3 errors in 2 files."
      ])
    });
  });
});

function makeFixtureRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function writeFixture(root: string, filename: string, fixture: unknown): void {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, filename), `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
}

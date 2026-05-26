import { describe, expect, it } from "vitest";
import { compressHistory } from "./compressor.js";

describe("compressor", () => {
  it("compresses TypeScript diagnostics while retaining locations, codes, messages, and summary counts", () => {
    const repeatedContext = [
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
    ].join("\n");
    const output = [
      "src/components/CheckoutPanel.tsx(42,25): error TS2322: Type 'number' is not assignable to type 'string'.",
      repeatedContext.repeat(80),
      "src/components/CheckoutPanel.tsx(58,15): error TS2322: Type 'string' is not assignable to type 'number'.",
      repeatedContext.repeat(80),
      "src/server/orders.ts(12,10): error TS2305: Module '\"./fixtures\"' has no exported member 'missingOrder'.",
      repeatedContext.repeat(80),
      "Found 3 errors in 2 files."
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(1);
    expect(result.charsRemoved).toBeGreaterThan(1000);

    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput.length).toBeLessThan(output.length);
    expect(compressedOutput).toContain("src/components/CheckoutPanel.tsx(42,25): error TS2322: Type 'number' is not assignable to type 'string'.");
    expect(compressedOutput).toContain("src/components/CheckoutPanel.tsx(58,15): error TS2322: Type 'string' is not assignable to type 'number'.");
    expect(compressedOutput).toContain("src/server/orders.ts(12,10): error TS2305: Module '\"./fixtures\"' has no exported member 'missingOrder'.");
    expect(compressedOutput).toContain("Found 3 errors in 2 files.");
    expect(compressedOutput).toContain("[Signal Recycler: compressed TypeScript diagnostics");
    expect(compressedOutput).not.toContain("[Signal Recycler: compressed 0 chars of noise");
    expect(compressedOutput).not.toContain("41 | export function CheckoutPanel()");
  });

  it("preserves TypeScript diagnostic continuation lines while dropping pretty source frames", () => {
    const repeatedContext = [
      "src/server/routes.ts",
      "  17 | router.post('/orders', createOrder);",
      "     |                        ^",
      "  18 | router.post('/refunds', createRefund);",
      ""
    ].join("\n");
    const output = [
      "src/server/routes.ts(17,24): error TS2769: No overload matches this call.",
      "  Overload 1 of 2, '(path: string, handler: RequestHandler): Router', gave the following error.",
      "    Argument of type '(input: CreateOrderInput) => Promise<Order>' is not assignable to parameter of type 'RequestHandler'.",
      "  Overload 2 of 2, '(path: RegExp, handler: RequestHandler): Router', gave the following error.",
      ...Array.from({ length: 160 }, () => repeatedContext),
      "src/server/routes.ts(18,25): error TS2322: Type 'string' is not assignable to type 'number'.",
      "Found 2 errors in 1 file."
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(1);
    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).toContain("src/server/routes.ts(17,24): error TS2769: No overload matches this call.");
    expect(compressedOutput).toContain("Overload 1 of 2");
    expect(compressedOutput).toContain("Argument of type '(input: CreateOrderInput) => Promise<Order>'");
    expect(compressedOutput).toContain("Overload 2 of 2");
    expect(compressedOutput).toContain("src/server/routes.ts(18,25): error TS2322");
    expect(compressedOutput).not.toContain("17 | router.post('/orders', createOrder);");
    expect(compressedOutput).not.toContain("|                        ^");
  });

  it("drops TypeScript pretty underline marker lines that use tildes", () => {
    const repeatedContext = [
      "src/server/routes.ts",
      "  17 | router.post('/orders', createOrder);",
      "     |                        ~~~~~~~~~~~",
      "  18 | router.post('/refunds', createRefund);",
      ""
    ].join("\n");
    const output = [
      "src/server/routes.ts(17,24): error TS2769: No overload matches this call.",
      "  Overload 1 of 2, '(path: string, handler: RequestHandler): Router', gave the following error.",
      ...Array.from({ length: 160 }, () => repeatedContext),
      "Found 1 error in 1 file."
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(1);
    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).toContain("src/server/routes.ts(17,24): error TS2769");
    expect(compressedOutput).toContain("Overload 1 of 2");
    expect(compressedOutput).toContain("Found 1 error in 1 file.");
    expect(compressedOutput).not.toContain("17 | router.post('/orders', createOrder);");
    expect(compressedOutput).not.toContain("|                        ~~~~~~~~~~~");
  });

  it("preserves locationless and pretty-mode TypeScript diagnostics", () => {
    const red = "\u001B[31m";
    const clear = "\u001B[39m";
    const repeatedContext = [
      "src/index.ts:2:7",
      "  1 | import { missing } from './missing';",
      "  2 | const value: string = 42;",
      "    |       ~~~~~",
      "  3 | console.log(value);",
      ""
    ].join("\n");
    const output = [
      `${red}src/index.ts:2:7 - error TS2322: Type 'number' is not assignable to type 'string'.${clear}`,
      repeatedContext.repeat(120),
      "error TS18003: No inputs were found in config file 'tsconfig.json'.",
      repeatedContext.repeat(120),
      "Found 2 errors in the same file, starting at: src/index.ts:2"
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(1);
    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).toContain("src/index.ts:2:7 - error TS2322");
    expect(compressedOutput).toContain("error TS18003: No inputs were found in config file");
    expect(compressedOutput).toContain("Found 2 errors in the same file, starting at: src/index.ts:2");
    expect(compressedOutput).not.toContain("const value: string = 42;");
    expect(compressedOutput).not.toContain("|       ~~~~~");
  });

  it("does not fall back to generic compression for diagnostic-only TypeScript output", () => {
    const diagnostics = Array.from({ length: 36 }, (_, index) => {
      const fileNumber = index + 1;
      return [
        `../../../../../tmp/signal-recycler-real-tsc/src/failure-${fileNumber}.ts(1,14): error TS2322: Type 'number' is not assignable to type 'string'.`,
        `../../../../../tmp/signal-recycler-real-tsc/src/failure-${fileNumber}.ts(3,16): error TS2339: Property 'missing' does not exist on type '{ ready: boolean; }'.`
      ].join("\n");
    }).join("\n");
    const items = [{ type: "shell_call_output", output: `${diagnostics}\n` }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(0);

    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).toContain("failure-1.ts(1,14): error TS2322");
    expect(compressedOutput).toContain("failure-26.ts(1,14): error TS2322");
    expect(compressedOutput).toContain("failure-36.ts(3,16): error TS2339");
    expect(compressedOutput).not.toContain("[Signal Recycler: compressed");
  });

  it("preserves Vitest failure signals when noisy output is compressed", () => {
    const output = [
      " WARN  vite cache warning before test output",
      "RUN v4.1.5 /repo",
      ...Array.from({ length: 120 }, (_, index) => ` ✓ src/passing-${index}.test.ts > fixture ${index}`),
      "FAIL src/math.test.ts > calculator > adds rounded totals",
      "AssertionError: expected 41 to be 42",
      " ❯ src/math.test.ts:27:16",
      ...Array.from({ length: 120 }, (_, index) => ` ✓ src/trailing-${index}.test.ts > fixture ${index}`),
      " Test Files  1 failed | 239 passed (240)",
      "      Tests  1 failed | 412 passed (413)",
      "   Duration  18.51s"
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(1);
    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).toContain("FAIL src/math.test.ts > calculator > adds rounded totals");
    expect(compressedOutput).toContain("AssertionError: expected 41 to be 42");
    expect(compressedOutput).toContain("src/math.test.ts:27:16");
    expect(compressedOutput).toContain("Test Files  1 failed | 239 passed (240)");
    expect(compressedOutput).toContain("Tests  1 failed | 412 passed (413)");
    expect(compressedOutput).not.toContain("src/passing-42.test.ts");
  });

  it("keeps Vitest output compressible when test failure text contains TypeScript diagnostics", () => {
    const output = [
      "RUN v4.1.5 /repo",
      ...Array.from({ length: 120 }, (_, index) => ` ✓ src/passing-${index}.test.ts > fixture ${index}`),
      "FAIL src/typecheck-wrapper.test.ts > reports compiler output",
      "src/example.ts(1,14): error TS2322: Type 'number' is not assignable to type 'string'.",
      " ❯ src/typecheck-wrapper.test.ts:27:16",
      ...Array.from({ length: 120 }, (_, index) => ` ✓ src/trailing-${index}.test.ts > fixture ${index}`),
      " Test Files  1 failed | 239 passed (240)",
      "      Tests  1 failed | 412 passed (413)"
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(1);
    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).toContain("FAIL src/typecheck-wrapper.test.ts > reports compiler output");
    expect(compressedOutput).toContain("src/example.ts(1,14): error TS2322");
    expect(compressedOutput).toContain("src/typecheck-wrapper.test.ts:27:16");
    expect(compressedOutput).not.toContain("src/passing-42.test.ts");
  });

  it("preserves pnpm recursive Vitest failure wrappers", () => {
    const output = [
      ...Array.from({ length: 80 }, (_, index) => `packages/api noisy setup line ${index}`),
      "/repo/apps/api:",
      " ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL Command failed with exit code 1: vitest run src/compressor.test.ts",
      ...Array.from({ length: 80 }, (_, index) => `packages/api noisy teardown line ${index}`)
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(1);
    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).toContain("/repo/apps/api:");
    expect(compressedOutput).toContain(
      "ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL Command failed with exit code 1: vitest run src/compressor.test.ts"
    );
    expect(compressedOutput).not.toContain("noisy setup line 40");
  });

  it("does not treat unrelated pnpm recursive failures as test output", () => {
    const output = [
      ...Array.from({ length: 80 }, (_, index) => `build setup line ${index}`),
      "/repo/apps/api:",
      " ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL Command failed with exit code 1: pnpm build",
      ...Array.from({ length: 80 }, (_, index) => `build teardown line ${index}`)
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).not.toContain("[Signal Recycler: omitted");
    expect(compressedOutput).toContain("build setup line 0");
    expect(compressedOutput).toContain("build teardown line 79");
  });

  it("does not treat vitest-like package names as Vitest commands", () => {
    const output = [
      ...Array.from({ length: 20 }, (_, index) => `build setup line ${index}`),
      "/repo/apps/api:",
      " ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL Command failed with exit code 1: pnpm --filter @org/vitest-utils build",
      "build failed: missing generated client",
      "  at packages/vitest-utils/src/build.ts:44:7",
      ...Array.from({ length: 20 }, (_, index) => `build teardown line ${index}`)
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).not.toContain("[Signal Recycler: omitted");
    expect(compressedOutput).toContain("build failed: missing generated client");
    expect(compressedOutput).toContain("packages/vitest-utils/src/build.ts:44:7");
  });

  it("does not route non-Vitest pnpm test failures through the Vitest line filter", () => {
    const output = [
      ...Array.from({ length: 20 }, (_, index) => `tap setup line ${index}`),
      "/repo/apps/api:",
      " ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL Command failed with exit code 1: pnpm test",
      "not ok 12 should persist user settings",
      "  error: expected persisted value to match fixture",
      "  at test/persistence.test.js:44:7",
      ...Array.from({ length: 20 }, (_, index) => `tap teardown line ${index}`)
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).not.toContain("[Signal Recycler: omitted");
    expect(compressedOutput).toContain("not ok 12 should persist user settings");
    expect(compressedOutput).toContain("expected persisted value to match fixture");
  });

  it("preserves ANSI-colored Vitest failures, standard errors, stack frames, and assertion diffs", () => {
    const red = "\u001B[31m";
    const green = "\u001B[32m";
    const clear = "\u001B[39m";
    const output = [
      `${red}RUN v4.1.5 /repo${clear}`,
      ...Array.from({ length: 120 }, (_, index) => ` ${green}✓${clear} src/passing-${index}.test.ts > fixture ${index}`),
      `${red}FAIL${clear} src/config.test.ts > loads settings`,
      `${red}TypeError: Cannot read properties of undefined${clear}`,
      ` ${red}❯${clear} src/config.ts:42:9`,
      "    at loadConfig (/repo/apps/api/src/config.ts:42:9)",
      "- Expected",
      "+ Received",
      ...Array.from({ length: 120 }, (_, index) => ` teardown line ${index}`),
      " Test Files  1 failed | 239 passed (240)",
      "      Tests  1 failed | 412 passed (413)"
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(1);
    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).toContain(`${red}FAIL${clear} src/config.test.ts > loads settings`);
    expect(compressedOutput).toContain(`${red}TypeError: Cannot read properties of undefined${clear}`);
    expect(compressedOutput).toContain(` ${red}❯${clear} src/config.ts:42:9`);
    expect(compressedOutput).toContain("at loadConfig (/repo/apps/api/src/config.ts:42:9)");
    expect(compressedOutput).toContain("- Expected");
    expect(compressedOutput).toContain("+ Received");
    expect(compressedOutput).not.toContain("src/passing-42.test.ts");
  });

  it("preserves broader JavaScript and Node coded error headlines", () => {
    const output = [
      "RUN v4.1.5 /repo",
      ...Array.from({ length: 120 }, (_, index) => ` ✓ src/passing-${index}.test.ts > fixture ${index}`),
      "FAIL src/errors.test.ts > reports range failures",
      "RangeError: Maximum call stack size exceeded",
      " ❯ src/errors.ts:12:3",
      "FAIL src/node-error.test.ts > reports coded node failures",
      "TypeError [ERR_INVALID_ARG_TYPE]: The \"path\" argument must be of type string.",
      " ❯ src/node-error.ts:8:11",
      ...Array.from({ length: 120 }, (_, index) => ` teardown line ${index}`),
      " Test Files  2 failed | 239 passed (241)",
      "      Tests  2 failed | 412 passed (414)"
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(1);
    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).toContain("RangeError: Maximum call stack size exceeded");
    expect(compressedOutput).toContain(
      "TypeError [ERR_INVALID_ARG_TYPE]: The \"path\" argument must be of type string."
    );
    expect(compressedOutput).not.toContain("src/passing-42.test.ts");
  });

  it("does not keep passing titles that merely contain expected to", () => {
    const output = [
      "RUN v4.1.5 /repo",
      ...Array.from({ length: 120 }, (_, index) => ` ✓ src/passing-${index}.test.ts > should be expected to pass ${index}`),
      "FAIL src/math.test.ts > calculator > reports the real failure",
      "AssertionError: expected 41 to be 42",
      " ❯ src/math.test.ts:27:16",
      ...Array.from({ length: 120 }, (_, index) => ` ✓ src/trailing-${index}.test.ts > should be expected to pass ${index}`),
      " Test Files  1 failed | 239 passed (240)",
      "      Tests  1 failed | 412 passed (413)"
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(1);
    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).toContain("FAIL src/math.test.ts > calculator > reports the real failure");
    expect(compressedOutput).toContain("AssertionError: expected 41 to be 42");
    expect(compressedOutput).not.toContain("should be expected to pass 42");
  });

  it("does not fall back to generic compression for identified Vitest output", () => {
    const output = [
      "RUN v4.1.5 /repo",
      ...Array.from({ length: 35 }, (_, index) => `expected value ${index} to equal ${index}`),
      "FAIL src/middle.test.ts > failure that generic head tail would drop",
      ...Array.from({ length: 35 }, (_, index) => `expected trailing value ${index} to equal ${index}`)
    ].join("\n");
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(0);
    expect(result.items[0]).toEqual(items[0]);
  });

  it("should not compress '0 errors' output", () => {
    const output = "Successfully finished build. Found 0 errors and 0 failures." + ".".repeat(2000);
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(0);
    expect(result.items[0]).toEqual(items[0]);
  });

  it("should preserve the error if it is at the end of the output", () => {
    const head = "Starting process...\n" + ".".repeat(2000) + "\n";
    const error = "CRITICAL ERROR: Disk full";
    const output = head + error;
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(1);
    const compressedOutput = (result.items[0] as { output: string }).output;
    expect(compressedOutput).toContain(error);
    expect(compressedOutput).toContain("Starting process...");
    expect(compressedOutput).toContain("[Signal Recycler: compressed");
  });

  it("should not compress if net savings are too small", () => {
    const output = "error: " + ".".repeat(843);
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    expect(result.compressions).toBe(0);
    expect(result.charsRemoved).toBe(0);
  });

  it("should accurately report net characters removed", () => {
    const output = "error: " + ".".repeat(2000);
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);

    const compressedOutput = (result.items[0] as { output: string }).output;
    const expectedRawRemoved = output.length - 800;
    const marker = `\n… [Signal Recycler: compressed ${expectedRawRemoved} chars of noise] …\n`;
    const expectedNetRemoved = expectedRawRemoved - marker.length;

    expect(result.charsRemoved).toBe(expectedNetRemoved);
    expect(compressedOutput.length).toBe(output.length - expectedNetRemoved);
  });
});

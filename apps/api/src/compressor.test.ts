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

  it("should not compress '0 errors' output", () => {
    const output = "Successfully finished build. Found 0 errors and 0 failures." + ".".repeat(2000);
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);
    
    expect(result.compressions).toBe(0);
    expect(result.items[0]).toEqual(items[0]);
  });

  it("should preserve the error if it is at the end of the output", () => {
    // 2000 dots + error at the end. Total ~2025 chars.
    // KEEP_HEAD(400) + KEEP_TAIL(400) = 800 kept.
    // Error is in the last 400 chars, so it should be preserved.
    const head = "Starting process...\n" + ".".repeat(2000) + "\n";
    const error = "CRITICAL ERROR: Disk full";
    const output = head + error;
    const items = [{ type: "shell_call_output", output }];
    const result = compressHistory(items);
    
    expect(result.compressions).toBe(1);
    const compressedOutput = (result.items[0] as any).output;
    expect(compressedOutput).toContain(error);
    expect(compressedOutput).toContain("Starting process...");
    expect(compressedOutput).toContain("[Signal Recycler: compressed");
  });

  it("should not compress if net savings are too small", () => {
    // Length = 850. KEEP_HEAD(400) + KEEP_TAIL(400) = 800.
    // rawRemoved = 50. Overhead marker is > 50 chars.
    // netRemoved will be negative or below MIN_SAVING(200).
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
    
    const compressedOutput = (result.items[0] as any).output;
    const expectedRawRemoved = output.length - 800; // head(400) + tail(400)
    const marker = `\n… [Signal Recycler: compressed ${expectedRawRemoved} chars of noise] …\n`;
    const expectedNetRemoved = expectedRawRemoved - marker.length;
    
    expect(result.charsRemoved).toBe(expectedNetRemoved);
    expect(compressedOutput.length).toBe(output.length - expectedNetRemoved);
  });
});

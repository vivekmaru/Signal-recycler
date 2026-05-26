// Chars to keep at the start and end of a compressed item so context isn't completely lost.
const KEEP_HEAD = 400
const KEEP_TAIL = 400

// Minimum net characters saved to justify the compression overhead.
const MIN_SAVING = 200

// Output types from the Responses API that can carry large noisy payloads.
const COMPRESSIBLE_TYPES = new Set([
  "shell_call_output",
  "local_shell_call_output",
  "function_call_output"
])

export type CompressResult = {
  items: unknown[]
  charsRemoved: number
  tokensRemoved: number
  compressions: number
}

/**
 * Decide whether a piece of output text qualifies as noise worth compressing.
 *
 * Trade-offs to consider:
 *  - Too aggressive: risk losing context Codex needs to reason about the failure
 *  - Too conservative: large stack traces bloat the context and cost real tokens
 *  - Pattern-based is safer than length-only: only compress when there's a clear
 *    error signal, not just because the output is long
 *
 * We now keep both a head and tail window to ensure we don't lose the final
 * error message which is usually at the bottom of a stack trace.
 */
function isNoisyContent(text: string): boolean {
  const NOISE_PATTERNS = [
    /\berror\b/i,
    /\bfailed\b/i,
    /traceback \(most recent call last\)/i,
    /stack trace:/i,
    /\bnpm ERR!/i,
    /\bEACCES\b/,
    /\bENOENT\b/,
    /\bSyntaxError\b/,
    /\bTypeError\b/,
    /\bReferenceError\b/,
    /[1-9]\d* (errors?|failures?)/i,
    /FAILED \d+/,
    /✗|✕|FAIL\b/
  ]
  return NOISE_PATTERNS.some((p) => p.test(text))
}

function tryCompressTypeScriptDiagnostics(output: string): { output: string; charsRemoved: number } | null {
  const lines = output.split(/\r?\n/)
  const retainedLines: string[] = []
  let diagnosticLines = 0
  let continuationLines = 0
  let summaryLines = 0
  let retainingContinuation = false

  for (const line of lines) {
    if (isTypeScriptDiagnosticLine(line)) {
      retainedLines.push(line)
      diagnosticLines++
      retainingContinuation = true
      continue
    }

    if (isTypeScriptSummaryLine(line)) {
      retainedLines.push(line)
      summaryLines++
      retainingContinuation = false
      continue
    }

    if (retainingContinuation && isTypeScriptContinuationLine(line)) {
      retainedLines.push(line)
      continuationLines++
      continue
    }

    if (line.trim() !== "") {
      retainingContinuation = false
    }
  }

  if (diagnosticLines === 0) return null

  const marker = [
    `[Signal Recycler: compressed TypeScript diagnostics; retained ${diagnosticLines} diagnostic line(s)`,
    continuationLines > 0 ? `, ${continuationLines} continuation line(s)` : "",
    summaryLines > 0 ? ` and ${summaryLines} summary line(s)]` : "]"
  ].join("")
  const compressedOutput = [marker, ...retainedLines].join("\n")
  const netRemoved = output.length - compressedOutput.length

  if (netRemoved < MIN_SAVING) return null

  return { output: compressedOutput, charsRemoved: netRemoved }
}

function hasTypeScriptDiagnostics(output: string): boolean {
  return output.split(/\r?\n/).some((line) => isTypeScriptDiagnosticLine(line))
}

function isTypeScriptDiagnosticLine(line: string): boolean {
  const plainLine = stripAnsi(line)
  return (
    /^.+\(\d+,\d+\): (?:error|warning) TS\d+: .+$/.test(plainLine) ||
    /^.+:\d+:\d+\s+-\s+(?:error|warning) TS\d+: .+$/.test(plainLine) ||
    /^(?:error|warning) TS\d+: .+$/.test(plainLine)
  )
}

function isTypeScriptContinuationLine(line: string): boolean {
  if (!/^\s+\S/.test(line)) return false
  if (/^\s*\d+\s+\|/.test(line)) return false
  if (/^\s*\|\s*(?:\^+|~+)/.test(line)) return false
  return true
}

function isTypeScriptSummaryLine(line: string): boolean {
  const plainLine = stripAnsi(line)
  return /^Found \d+ errors?(?: in (?:\d+ files?|the same file, starting at: .+))?\.?$/.test(plainLine)
}

function isVitestOrPnpmTestOutput(text: string): boolean {
  const plainText = stripAnsi(text)
  const hasVitestMarker =
    /(^|\n)\s*RUN\s+v\d+\.\d+\.\d+/m.test(plainText) ||
    /(^|\n)\s*Test Files\s+.*\b(?:failed|passed)\b/m.test(plainText)
  const hasPnpmVitestCommand = plainText
    .split(/\r?\n/)
    .some((line) => isPnpmRecursiveVitestCommandLine(line))
  return (
    hasVitestMarker ||
    hasPnpmVitestCommand
  )
}

function isPnpmRecursiveVitestCommandLine(line: string): boolean {
  if (!/\bERR_PNPM_RECURSIVE_(?:EXEC|RUN)_FIRST_FAIL\b/i.test(line)) return false

  const commandMatch = line.match(/Command failed with exit code \d+:\s*(?<command>.*)$/i)
  const command = commandMatch?.groups?.command ?? line
  const tokens = command.split(/\s+/).map((token) => token.replace(/^['"]|['"]$/g, ""))
  return tokens.some((token) => /(?:^|\/)vitest(?:\.(?:cmd|ps1|sh|js|cjs|mjs|exe))?$/i.test(token))
}

function isVitestSignalLine(line: string): boolean {
  const plainLine = stripAnsi(line)
  if (isTypeScriptDiagnosticLine(plainLine)) return true

  const SIGNAL_PATTERNS = [
    /^\s*RUN\s+v\d+\.\d+\.\d+/,
    /^\s*FAIL\s+\S+/,
    /^\s*(?:×|✗|✕)\s+/,
    /^\s*❯\s+\S+\.(?:test|spec)\.[cm]?[jt]sx?:\d+:\d+/,
    /\b\S+\.(?:test|spec)\.[cm]?[jt]sx?:\d+:\d+\b/,
    /^\s*❯\s+\S+\.[cm]?[jt]sx?:\d+:\d+/,
    /^\s*at\s+.*\(?\S+\.[cm]?[jt]sx?:\d+:\d+\)?/,
    /^\S.*\/(?:apps|packages)\/[^:\s]+:$/,
    /\b(?:[A-Z][A-Za-z0-9_]*Error|Error)(?:\s+\[[A-Z0-9_]+\])?:(?:\s|$)/,
    /^\s*[-+]?\s*(?:Expected|Received)\b:?/,
    /^\s*expected\b.*\bto\b/i,
    /^\s*(?:Test Files|Tests|Start at|Duration)\s+/,
    /\bERR_PNPM_RECURSIVE_(?:EXEC|RUN)_FIRST_FAIL\b/,
    /Command failed with exit code \d+/
  ]
  return SIGNAL_PATTERNS.some((pattern) => pattern.test(plainLine))
}

function compressVitestOutput(output: string): { output: string; charsRemoved: number } | null {
  if (!isVitestOrPnpmTestOutput(output)) return null

  const lines = output.split("\n")
  const compressedLines: string[] = []
  let omitted = 0

  const flushOmitted = () => {
    if (omitted === 0) return
    compressedLines.push(`[Signal Recycler: omitted ${omitted} passing/noisy test line(s)]`)
    omitted = 0
  }

  for (const line of lines) {
    if (isVitestSignalLine(line)) {
      flushOmitted()
      compressedLines.push(line)
    } else {
      omitted++
    }
  }
  flushOmitted()

  const compressed = compressedLines.join("\n")
  const charsRemoved = output.length - compressed.length
  if (charsRemoved < MIN_SAVING) return null

  return { output: compressed, charsRemoved }
}

function tryCompressItem(item: unknown): { item: unknown; charsRemoved: number } | null {
  if (!isPlainObject(item)) return null
  if (!COMPRESSIBLE_TYPES.has(String(item["type"]))) return null

  const output = item["output"]
  if (typeof output !== "string") return null

  if (isVitestOrPnpmTestOutput(output)) {
    const vitestResult = compressVitestOutput(output)
    if (!vitestResult) return null
    return {
      item: {
        ...item,
        output: vitestResult.output
      },
      charsRemoved: vitestResult.charsRemoved
    }
  }

  const typeScriptResult = tryCompressTypeScriptDiagnostics(output)
  if (typeScriptResult) {
    return {
      item: {
        ...item,
        output: typeScriptResult.output
      },
      charsRemoved: typeScriptResult.charsRemoved
    }
  }
  if (hasTypeScriptDiagnostics(output)) return null
  
  // Only compress if the output is long enough to have a head, tail, AND meaningful savings.
  if (output.length <= KEEP_HEAD + KEEP_TAIL + MIN_SAVING) return null
  if (!isNoisyContent(output)) return null

  const head = output.slice(0, KEEP_HEAD)
  const tail = output.slice(-KEEP_TAIL)
  const rawRemoved = output.length - (KEEP_HEAD + KEEP_TAIL)
  
  const marker = `\n… [Signal Recycler: compressed ${rawRemoved} chars of noise] …\n`
  const netRemoved = rawRemoved - marker.length

  // If the marker overhead eats up too much of the savings, skip it.
  if (netRemoved < MIN_SAVING) return null

  return {
    item: {
      ...item,
      output: `${head}${marker}${tail}`
    },
    charsRemoved: netRemoved
  }
}

export function compressHistory(items: unknown[]): CompressResult {
  let netCharsRemoved = 0
  let compressions = 0

  const compressed = items.map((item) => {
    const result = tryCompressItem(item)
    if (!result) return item
    netCharsRemoved += result.charsRemoved
    compressions++
    return result.item
  })

  return {
    items: compressed,
    charsRemoved: netCharsRemoved,
    // Use the net characters removed for a more accurate token estimate.
    tokensRemoved: Math.round(netCharsRemoved / 4),
    compressions
  }
}

export function compressRequestBody(body: unknown): { body: unknown; result: CompressResult | null } {
  if (!isPlainObject(body)) return { body, result: null }
  if (!Array.isArray(body["input"])) return { body, result: null }

  const result = compressHistory(body["input"] as unknown[])
  if (result.charsRemoved === 0) return { body, result: null }

  return { body: { ...body, input: result.items }, result }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function stripAnsi(text: string): string {
  return text.replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, "")
}

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  type AgentAdapter,
  type ContextChunk,
  type ContextRetrievalResult
} from "@signal-recycler/shared";
import { injectPlaybookRules } from "../playbook.js";
import { type SignalRecyclerStore } from "../store.js";
import { type ContextIndexStore } from "./contextIndexStore.js";
import { retrieveContextChunks } from "./contextIndexRetrieval.js";
import { recordMemoryInjection } from "./memoryInjection.js";
import { retrieveRelevantMemories } from "./memoryRetrieval.js";

const MAX_CONTEXT_SKIPPED_AUDIT_ENTRIES = 50;
const MAX_EXPLICIT_CONTEXT_PROMOTIONS = 10;
const MAX_EXPLICIT_CONTEXT_CANDIDATES_INSPECTED = 100;
const EXPLICIT_CONTEXT_MATCH_REASON = "Explicitly matched a path or symbol in the prompt";
const DEFAULT_CONTEXT_CHUNK_CHAR_LIMIT = 1200;
const DEFAULT_CONTEXT_TOTAL_CHAR_LIMIT = 3600;
const DEFAULT_REHYDRATED_CONTEXT_CHAR_LIMIT = 600;

type ContextRehydrationReason = "path_match" | "symbol_match";

type RehydratedContextChunk = {
  chunkId: string;
  sourceType: ContextChunk["sourceType"];
  path: string;
  lineStart: number;
  lineEnd: number;
  hash: string;
  indexedAt: string;
  reason: ContextRehydrationReason;
  matchedHint: string;
  focusHint: string | null;
  excerpt: string;
  rawReference: {
    chunkId: string;
    sourceType: ContextChunk["sourceType"];
    path: string;
    lineStart: number;
    lineEnd: number;
    hash: string;
    indexedAt: string;
  };
};

type ContextRehydrationResult = {
  query: string;
  rehydrated: RehydratedContextChunk[];
  metrics: {
    rehydratedChunks: number;
    tokensAdded: number;
    contextChars: number;
    contextBudgetChars: number;
    tokenBudgetDelta: number;
  };
};
const DEFAULT_CONTEXT_MIN_SCORE = 0;

export type ContextEnvelopeInput = {
  store: SignalRecyclerStore;
  contextIndexStore?: ContextIndexStore;
  projectId: string;
  sessionId: string;
  adapter: AgentAdapter;
  prompt: string;
  workingDirectory?: string;
  limit?: number;
  contextLimit?: number;
  contextMinScore?: number;
  contextMaxChunkChars?: number;
  contextMaxTotalChars?: number;
  contextRehydrationMaxChars?: number;
};

export function buildContextEnvelope(input: ContextEnvelopeInput) {
  const retrieval = retrieveRelevantMemories({
    store: input.store,
    projectId: input.projectId,
    query: input.prompt,
    limit: input.limit ?? 5
  });

  recordContextEnvelopeEvent(input.store, {
    sessionId: input.sessionId,
    category: "memory_retrieval",
    title: `Retrieved ${retrieval.metrics.selectedMemories} of ${retrieval.metrics.approvedMemories} approved memories`,
    body: buildMemoryRetrievalSummary(
      retrieval.metrics.selectedMemories,
      retrieval.metrics.skippedMemories
    ),
    metadata: {
      projectId: input.projectId,
      query: retrieval.query,
      selected: retrieval.selected,
      skipped: retrieval.skipped,
      metrics: retrieval.metrics
    }
  });

  let prompt = input.prompt;
  try {
    recordMemoryInjection({
      store: input.store,
      projectId: input.projectId,
      sessionId: input.sessionId,
      adapter: input.adapter,
      memories: retrieval.memories,
      reason: "approved_project_memory",
      metadata: {
        retrieval: {
          query: retrieval.query,
          selected: retrieval.selected,
          skipped: retrieval.skipped,
          metrics: retrieval.metrics
        }
      }
    });
  } catch (error) {
    console.warn("[signal-recycler] Context envelope memory audit failed", error);
  }

  const contextIndexStore = input.contextIndexStore;
  const contextResult = contextIndexStore
    ? buildSourceContextEnvelope({ ...input, contextIndexStore })
    : null;
  if (contextResult) {
    prompt = injectProjectContext(
      prompt,
      contextResult.chunks,
      input.contextMaxChunkChars ?? DEFAULT_CONTEXT_CHUNK_CHAR_LIMIT
    );
    prompt = injectRehydratedContext(prompt, contextResult.rehydration.rehydrated);
  }
  prompt = injectPlaybookRules(prompt, retrieval.memories);

  return {
    prompt,
    retrieval,
    memoryIds: retrieval.memories.map((memory) => memory.id),
    contextRetrieval: contextResult?.retrieval ?? null,
    contextChunkIds: contextResult?.chunks.map((chunk) => chunk.id) ?? [],
    contextRehydration: contextResult?.rehydration ?? null,
    rehydratedContextChunkIds: contextResult?.rehydration.rehydrated.map((chunk) => chunk.chunkId) ?? []
  };
}

function buildMemoryRetrievalSummary(selected: number, skipped: number): string {
  return `Selected ${selected} approved memor${selected === 1 ? "y" : "ies"}; skipped ${skipped}.`;
}

function recordContextEnvelopeEvent(
  store: SignalRecyclerStore,
  event: Parameters<SignalRecyclerStore["createEvent"]>[0]
): void {
  try {
    store.createEvent(event);
  } catch (error) {
    console.warn(`[signal-recycler] Context envelope ${event.category} audit failed`, error);
  }
}

function buildSourceContextEnvelope(input: ContextEnvelopeInput & { contextIndexStore: ContextIndexStore }) {
  const rawRetrieval = retrieveContextChunks({
    store: input.contextIndexStore,
    projectId: input.projectId,
    query: input.prompt,
    limit: input.contextLimit ?? 5
  });
  if (rawRetrieval.metrics.indexedChunks === 0) return null;

  const retrieval = prioritizeExplicitContextCandidates({
    retrieval: rawRetrieval,
    contextIndexStore: input.contextIndexStore,
    projectId: input.projectId,
    workingDirectory: input.workingDirectory,
    query: input.prompt
  });

  const { chunks, retrieval: selectedRetrieval, rehydration } = selectInjectableContextChunks({
    retrieval,
    contextIndexStore: input.contextIndexStore,
    projectId: input.projectId,
    workingDirectory: input.workingDirectory,
    minScore: input.contextMinScore ?? DEFAULT_CONTEXT_MIN_SCORE,
    maxChunkChars: input.contextMaxChunkChars ?? DEFAULT_CONTEXT_CHUNK_CHAR_LIMIT,
    maxTotalChars: input.contextMaxTotalChars ?? DEFAULT_CONTEXT_TOTAL_CHAR_LIMIT,
    maxRehydrationChars: input.contextRehydrationMaxChars ?? DEFAULT_REHYDRATED_CONTEXT_CHAR_LIMIT,
    query: input.prompt
  });

  recordContextEnvelopeEvent(input.store, {
    sessionId: input.sessionId,
    category: "context_retrieval",
    title: `Retrieved ${selectedRetrieval.metrics.selectedChunks} of ${selectedRetrieval.metrics.indexedChunks} indexed context chunks`,
    body: buildContextRetrievalSummary(
      selectedRetrieval.metrics.selectedChunks,
      selectedRetrieval.metrics.skippedChunks
    ),
    metadata: {
      projectId: input.projectId,
      ...buildContextRetrievalAudit(selectedRetrieval)
    }
  });

  if (chunks.length > 0) {
    recordContextEnvelopeEvent(input.store, {
      sessionId: input.sessionId,
      category: "context_injection",
      title: `Injected ${chunks.length} context chunk${chunks.length === 1 ? "" : "s"}`,
      body: chunks
        .map((chunk) => `- ${chunk.sourceType}: ${formatChunkLocation(chunk)}`)
        .join("\n"),
      metadata: {
        projectId: input.projectId,
        adapter: input.adapter,
        reason: "indexed_project_context",
        contextChunkIds: chunks.map((chunk) => chunk.id),
        sources: chunks.map((chunk) => ({
          id: chunk.id,
          sourceType: chunk.sourceType,
          path: chunk.path,
          lineStart: chunk.lineStart,
          lineEnd: chunk.lineEnd,
          hash: chunk.hash,
          indexedAt: chunk.indexedAt
        })),
        retrieval: buildContextRetrievalAudit(selectedRetrieval)
      }
    });
  }

  if (rehydration.rehydrated.length > 0) {
    recordContextEnvelopeEvent(input.store, {
      sessionId: input.sessionId,
      category: "context_rehydration",
      title: `Rehydrated ${rehydration.rehydrated.length} pruned context chunk${rehydration.rehydrated.length === 1 ? "" : "s"}`,
      body: rehydration.rehydrated
        .map((chunk) => `- ${chunk.reason}: ${formatChunkLocation(chunk)}`)
        .join("\n"),
      metadata: {
        projectId: input.projectId,
        adapter: input.adapter,
        reason: "jit_path_or_symbol_match",
        sources: rehydration.rehydrated.map(({ excerpt: _excerpt, ...source }) => source),
        metrics: rehydration.metrics,
        retrieval: buildContextRetrievalAudit(selectedRetrieval)
      }
    });
  }

  return { retrieval: selectedRetrieval, chunks, rehydration };
}

function buildContextRetrievalSummary(selected: number, skipped: number): string {
  return `Selected ${selected} indexed context chunk${selected === 1 ? "" : "s"}; skipped ${skipped}.`;
}

function injectProjectContext(prompt: string, chunks: ContextChunk[], maxChunkChars: number): string {
  if (chunks.length === 0) return prompt;
  const cleaned = stripContextBlocks(prompt).trimStart();
  const block = renderProjectContextBlock(chunks, maxChunkChars);
  return `${block}\n\n${cleaned}`.trim();
}

function injectRehydratedContext(prompt: string, chunks: RehydratedContextChunk[]): string {
  if (chunks.length === 0) return prompt;
  const cleaned = stripRehydratedContextBlocks(prompt).trimStart();
  const block = renderRehydratedContextBlock(chunks);
  return `${block}\n\n${cleaned}`.trim();
}

function renderProjectContextBlock(chunks: ContextChunk[], maxChunkChars: number): string {
  const body = chunks
    .map((chunk, index) =>
      [
        `${index + 1}. [${chunk.sourceType}] ${escapeEnvelopeText(formatChunkLocation(chunk))} hash=${escapeEnvelopeText(chunk.hash)}`,
        escapeEnvelopeText(truncateChunkText(chunk.text, maxChunkChars))
      ].join("\n")
    )
    .join("\n\n");

  return [
    "<signal-recycler-project-context>",
    "Signal Recycler Retrieved Project Context",
    "These indexed source and documentation chunks matched the current prompt. Use them as scoped context, but prefer the live repository if commands or files disagree.",
    body,
    "</signal-recycler-project-context>"
  ].join("\n");
}

function stripProjectContextBlocks(text: string): string {
  let cleaned = text;
  while (true) {
    const start = cleaned.indexOf("<signal-recycler-project-context>");
    const end = cleaned.indexOf("</signal-recycler-project-context>");
    if (start === -1 || end === -1 || end < start) return cleaned;
    cleaned = `${cleaned.slice(0, start)}${cleaned.slice(end + "</signal-recycler-project-context>".length)}`;
  }
}

function stripRehydratedContextBlocks(text: string): string {
  let cleaned = text;
  while (true) {
    const start = cleaned.indexOf("<signal-recycler-rehydrated-context>");
    const end = cleaned.indexOf("</signal-recycler-rehydrated-context>");
    if (start === -1 || end === -1 || end < start) return cleaned;
    cleaned = `${cleaned.slice(0, start)}${cleaned.slice(end + "</signal-recycler-rehydrated-context>".length)}`;
  }
}

function stripContextBlocks(text: string): string {
  return stripRehydratedContextBlocks(stripProjectContextBlocks(text));
}

function formatChunkLocation(chunk: Pick<ContextChunk, "path" | "lineStart" | "lineEnd">): string {
  return `${chunk.path}:${chunk.lineStart}-${chunk.lineEnd}`;
}

function renderRehydratedContextBlock(chunks: RehydratedContextChunk[]): string {
  const body = chunks
    .map((chunk, index) =>
      [
        `${index + 1}. [${chunk.sourceType}] ${escapeEnvelopeText(formatChunkLocation(chunk))} hash=${escapeEnvelopeText(chunk.hash)} reason=${chunk.reason} match=${escapeEnvelopeText(chunk.matchedHint)}${chunk.focusHint ? ` focus=${escapeEnvelopeText(chunk.focusHint)}` : ""}`,
        escapeEnvelopeText(chunk.excerpt)
      ].join("\n")
    )
    .join("\n\n");

  return [
    "<signal-recycler-rehydrated-context>",
    "Signal Recycler JIT Rehydrated Context",
    "These compact excerpts were rehydrated from indexed raw context because the current prompt matched a path or symbol that had been pruned from the normal context budget.",
    body,
    "</signal-recycler-rehydrated-context>"
  ].join("\n");
}

function truncateChunkText(text: string, maxChars: number): string {
  const normalized = text.trim();
  if (normalized.length <= maxChars) return normalized;
  const marker = "\n[truncated]";
  if (maxChars <= marker.length) return marker.slice(0, maxChars);
  return `${normalized.slice(0, maxChars - marker.length).trimEnd()}${marker}`;
}

function escapeEnvelopeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function buildContextRetrievalAudit(retrieval: ContextRetrievalResult) {
  const skipped = retrieval.skipped.slice(0, MAX_CONTEXT_SKIPPED_AUDIT_ENTRIES);
  return {
    query: retrieval.query,
    selected: retrieval.selected,
    skipped,
    skippedOmitted: Math.max(0, retrieval.skipped.length - skipped.length),
    metrics: retrieval.metrics
  };
}

function prioritizeExplicitContextCandidates(input: {
  retrieval: ContextRetrievalResult;
  contextIndexStore: ContextIndexStore;
  projectId: string;
  workingDirectory: string | undefined;
  query: string;
}): ContextRetrievalResult {
  const hints = extractRehydrationHints(input.query);
  const symbolPatterns = hints.symbols.map(buildIdentifierPattern);
  const explicitIds = new Set<string>();
  const selectedPathMatches: ContextRetrievalResult["selected"] = [];
  const selectedSymbolMatches: ContextRetrievalResult["selected"] = [];
  for (const decision of input.retrieval.selected) {
    const chunk = input.contextIndexStore.getChunk(input.projectId, decision.chunkId);
    if (!chunk) continue;
    if (matchesExplicitPathHint(chunk, hints, input.workingDirectory)) {
      explicitIds.add(chunk.id);
      selectedPathMatches.push({ ...decision, reason: EXPLICIT_CONTEXT_MATCH_REASON });
      continue;
    }
    if (!matchesExplicitSymbolHint(chunk, symbolPatterns)) continue;
    explicitIds.add(chunk.id);
    selectedSymbolMatches.push({ ...decision, reason: EXPLICIT_CONTEXT_MATCH_REASON });
  }
  const explicit = [...selectedPathMatches];

  let promotedCount = 0;
  const skippedById = new Map(input.retrieval.skipped.map((decision) => [decision.chunkId, decision]));
  const promote = (chunk: ContextChunk, countsTowardCap: boolean): void => {
    if ((countsTowardCap && promotedCount >= MAX_EXPLICIT_CONTEXT_PROMOTIONS) || explicitIds.has(chunk.id)) return;
    const decision = skippedById.get(chunk.id);
    if (!decision || decision.reason !== "not_relevant") return;
    explicitIds.add(chunk.id);
    if (countsTowardCap) promotedCount += 1;
    explicit.push({
      chunkId: chunk.id,
      rank: input.retrieval.selected.length + explicit.length + 1,
      score: Number.MAX_SAFE_INTEGER,
      reason: EXPLICIT_CONTEXT_MATCH_REASON,
      sourceType: chunk.sourceType,
      path: chunk.path,
      lineStart: chunk.lineStart,
      lineEnd: chunk.lineEnd,
      hash: chunk.hash
    });
  };

  const indexedPathChunks = input.contextIndexStore.findChunksByPaths(
    input.projectId,
    hints.paths
      .map((hint) => projectRelativePathHint(hint, input.workingDirectory))
      .filter((hint): hint is string => hint !== null)
  );
  for (const chunk of indexedPathChunks) {
    promote(chunk, false);
  }

  explicit.push(...selectedSymbolMatches);

  let inspectedSymbolCandidates = 0;
  for (const decision of input.retrieval.skipped) {
    if (promotedCount >= MAX_EXPLICIT_CONTEXT_PROMOTIONS) break;
    if (inspectedSymbolCandidates >= MAX_EXPLICIT_CONTEXT_CANDIDATES_INSPECTED) break;
    if (decision.reason !== "not_relevant") continue;
    inspectedSymbolCandidates += 1;
    const chunk = input.contextIndexStore.getChunk(input.projectId, decision.chunkId);
    if (!chunk || !matchesExplicitSymbolHint(chunk, symbolPatterns)) continue;
    promote(chunk, true);
  }

  if (explicitIds.size === 0) return input.retrieval;
  const selected = [
    ...explicit,
    ...input.retrieval.selected.filter((decision) => !explicitIds.has(decision.chunkId))
  ];
  const skipped = input.retrieval.skipped.filter((decision) => !explicitIds.has(decision.chunkId));
  return {
    ...input.retrieval,
    selected,
    skipped,
    metrics: {
      ...input.retrieval.metrics,
      selectedChunks: selected.length,
      skippedChunks: skipped.length
    }
  };
}

function matchesExplicitPathHint(
  chunk: ContextChunk,
  hints: RehydrationHints,
  workingDirectory: string | undefined
): boolean {
  return hints.paths.some((hint) => pathMatchesHint(chunk.path, hint, workingDirectory));
}

function matchesExplicitSymbolHint(chunk: ContextChunk, symbolPatterns: RegExp[]): boolean {
  if (chunk.sourceType !== "source" && chunk.sourceType !== "tests") return false;
  const lowerText = chunk.text.trim().toLowerCase();
  return symbolPatterns.some((pattern) => pattern.test(lowerText));
}

function projectRelativePathHint(hint: string, workingDirectory: string | undefined): string | null {
  const normalizedHint = normalizeHintPath(hint);
  if (!isAbsolutePathHint(normalizedHint)) return normalizedHint;
  if (!workingDirectory) return null;
  const normalizedWorkingDirectory = normalizeHintPath(workingDirectory).replace(/\/$/, "");
  if (normalizedHint === normalizedWorkingDirectory) return "";
  if (!normalizedHint.startsWith(`${normalizedWorkingDirectory}/`)) return null;
  return normalizedHint.slice(normalizedWorkingDirectory.length).replace(/^\/+/, "");
}

function selectInjectableContextChunks(input: {
  retrieval: ContextRetrievalResult;
  contextIndexStore: ContextIndexStore;
  projectId: string;
  workingDirectory: string | undefined;
  minScore: number;
  maxChunkChars: number;
  maxTotalChars: number;
  maxRehydrationChars: number;
  query: string;
}): { chunks: ContextChunk[]; retrieval: ContextRetrievalResult; rehydration: ContextRehydrationResult } {
  const chunks: ContextChunk[] = [];
  const rehydrated: RehydratedContextChunk[] = [];
  const selected: ContextRetrievalResult["selected"] = [];
  const skipped: ContextRetrievalResult["skipped"] = [...input.retrieval.skipped];
  let usedChars = 0;
  const hints = extractRehydrationHints(input.query);

  for (const decision of input.retrieval.selected) {
    if (decision.score < input.minScore) {
      if (decision.reason === EXPLICIT_CONTEXT_MATCH_REASON) {
        // Explicit targets bypass lexical score thresholds.
      } else {
        skipped.push({ chunkId: decision.chunkId, reason: "score_below_threshold" });
        continue;
      }
    }

    const chunk = input.contextIndexStore.getChunk(input.projectId, decision.chunkId);
    if (!chunk) {
      skipped.push({ chunkId: decision.chunkId, reason: "project_mismatch" });
      continue;
    }

    const freshness = checkChunkFreshness(chunk, input.workingDirectory);
    if (freshness === "stale") {
      skipped.push({ chunkId: decision.chunkId, reason: "stale_index" });
      continue;
    }
    if (freshness === "unavailable") {
      skipped.push({ chunkId: decision.chunkId, reason: "source_unavailable" });
      continue;
    }

    const chunkText = chunk.text.trim();
    const chunkChars = truncateChunkText(chunkText, input.maxChunkChars).length;
    if (usedChars + chunkChars > input.maxTotalChars) {
      skipped.push({ chunkId: decision.chunkId, reason: "budget_exceeded" });
      const remainingChars = input.maxTotalChars - usedChars;
      const rehydratedChunk = buildRehydratedContextChunk({
        chunk,
        hints,
        maxChars: Math.min(input.maxRehydrationChars, remainingChars),
        workingDirectory: input.workingDirectory
      });
      if (rehydratedChunk) {
        rehydrated.push(rehydratedChunk);
        usedChars += rehydratedChunk.excerpt.length;
      }
      continue;
    }

    chunks.push(chunk);
    selected.push(decision);
    usedChars += chunkChars;

    if (chunkText.length > input.maxChunkChars) {
      const rehydratedChunk = buildRehydratedContextChunk({
        chunk,
        hints,
        maxChars: Math.min(
          input.maxRehydrationChars,
          input.maxTotalChars - usedChars
        ),
        hiddenTextStart: Math.max(0, input.maxChunkChars - "\n[truncated]".length),
        workingDirectory: input.workingDirectory
      });
      if (rehydratedChunk) {
        rehydrated.push(rehydratedChunk);
        usedChars += rehydratedChunk.excerpt.length;
      }
    }
  }

  return {
    chunks,
    rehydration: {
      query: input.query,
      rehydrated,
      metrics: {
        rehydratedChunks: rehydrated.length,
        tokensAdded: estimateTokens(rehydrated.map((chunk) => chunk.excerpt).join("\n\n")),
        contextChars: usedChars,
        contextBudgetChars: input.maxTotalChars,
        tokenBudgetDelta: Math.max(0, Math.ceil((usedChars - input.maxTotalChars) / 4))
      }
    },
    retrieval: {
      ...input.retrieval,
      selected,
      skipped,
      metrics: {
        ...input.retrieval.metrics,
        selectedChunks: selected.length,
        skippedChunks: skipped.length
      }
    }
  };
}

function buildRehydratedContextChunk(input: {
  chunk: ContextChunk;
  hints: RehydrationHints;
  maxChars: number;
  hiddenTextStart?: number;
  workingDirectory?: string | undefined;
}): RehydratedContextChunk | null {
  if (input.maxChars < 80) return null;

  const normalizedText = input.chunk.text.trim();
  const lowerText = normalizedText.toLowerCase();
  const pathHint = input.hints.paths.find((hint) =>
    pathMatchesHint(input.chunk.path, hint, input.workingDirectory)
  );
  const symbolHint = input.hints.symbols.find((hint) => containsIdentifier(lowerText, hint));
  const hiddenText = input.hiddenTextStart === undefined ? lowerText : lowerText.slice(input.hiddenTextStart);
  const hiddenSymbolHint = input.hiddenTextStart === undefined
    ? symbolHint
    : input.hints.symbols.find((hint) => containsIdentifier(hiddenText, hint));
  const matchedHint = pathHint ?? symbolHint;
  if (!matchedHint || (input.hiddenTextStart !== undefined && !pathHint && !hiddenSymbolHint)) return null;

  const reason: ContextRehydrationReason = pathHint ? "path_match" : "symbol_match";
  const focusHint: string | null = pathHint
    ? pathFocusHint(input.chunk.path, input.hints.symbols, lowerText) ?? hiddenSymbolHint ?? null
    : symbolHint ?? null;
  const focusIndex = focusHint
    ? lowerText.indexOf(focusHint.toLowerCase())
    : input.hiddenTextStart;
  const excerpt = buildFocusedExcerpt(input.chunk.text, focusHint, input.maxChars, focusIndex);
  if (!excerpt) return null;

  const rawReference = {
    chunkId: input.chunk.id,
    sourceType: input.chunk.sourceType,
    path: input.chunk.path,
    lineStart: input.chunk.lineStart,
    lineEnd: input.chunk.lineEnd,
    hash: input.chunk.hash,
    indexedAt: input.chunk.indexedAt
  };

  return {
    ...rawReference,
    reason,
    matchedHint,
    focusHint: focusHint ?? null,
    excerpt,
    rawReference
  };
}

type RehydrationHints = {
  paths: string[];
  symbols: string[];
};

function extractRehydrationHints(query: string): RehydrationHints {
  const paths = extractPathHints(query);
  const symbols = Array.from(
    new Set(
      (query.toLowerCase().match(/[a-z_$][a-z0-9_$-]{3,}/g) ?? []).filter(
        (item) => !REHYDRATION_STOP_WORDS.has(item)
      )
    )
  );
  return { paths, symbols };
}

function extractPathHints(query: string): string[] {
  const paths = new Set<string>();
  const quotedPathPattern = /([`'"])([^`'"]*[\\/][^`'"]+)\1/g;
  for (const match of query.matchAll(quotedPathPattern)) {
    const pathHint = cleanPathHint(match[2] ?? "");
    if (pathHint) paths.add(pathHint);
  }

  const unquotedPathPattern = new RegExp(String.raw`(?:/|[A-Za-z]:[/\\])?(?:[A-Za-z0-9_.-]+(?:[/\\])+)+[A-Za-z0-9_.-]+`, "g");
  for (const match of query.matchAll(unquotedPathPattern)) {
    const pathHint = cleanPathHint(match[0]);
    if (pathHint) paths.add(pathHint);
  }

  return Array.from(paths);
}

function cleanPathHint(value: string): string {
  return value.replace(/^[`'"]+|[`'",.:;!?]+$/g, "").trim();
}

const REHYDRATION_STOP_WORDS = new Set([
  "change",
  "include",
  "errors",
  "error",
  "request",
  "requests",
  "context",
  "source",
  "signal",
  "recycler",
  "with",
  "without",
  "that",
  "this",
  "what",
  "where",
  "when",
  "from",
  "into",
  "json",
  "body",
  "fastify",
  "session",
  "routes",
  "registered"
]);

function pathMatchesHint(chunkPath: string, hint: string, workingDirectory?: string): boolean {
  const normalizedChunkPath = normalizeHintPath(chunkPath);
  const normalizedHint = normalizeHintPath(hint);
  if (isAbsolutePathHint(normalizedHint)) {
    const normalizedWorkingDirectory = workingDirectory
      ? normalizeHintPath(workingDirectory).replace(/\/$/, "")
      : null;
    const isWithinWorkingDirectory = normalizedWorkingDirectory &&
      (normalizedHint === normalizedWorkingDirectory || normalizedHint.startsWith(`${normalizedWorkingDirectory}/`))
    const relativeHint = isWithinWorkingDirectory
      ? normalizedHint.slice(normalizedWorkingDirectory.length).replace(/^\/+/, "")
      : normalizedHint;
    if (isWithinWorkingDirectory) return normalizedChunkPath === relativeHint;
    return (
      normalizedChunkPath === relativeHint ||
      normalizedChunkPath.endsWith(`/${relativeHint}`) ||
      relativeHint.endsWith(`/${normalizedChunkPath}`)
    );
  }
  return normalizedChunkPath === normalizedHint;
}

function normalizeHintPath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}

function isAbsolutePathHint(value: string): boolean {
  return value.startsWith("/") || /^[A-Za-z]:\//.test(value);
}

function pathFocusHint(chunkPath: string, symbols: string[], lowerText: string): string | null {
  const basename = chunkPath.split(/[\\/]/).at(-1)?.replace(/\.[^.]+$/, "") ?? "";
  const pathTerms = basename.split(/[^A-Za-z0-9_$]+/).filter((term) => term.length >= 4);
  const sourceSymbols = symbols.filter((hint) => containsIdentifier(lowerText, hint));
  return (
    sourceSymbols.find((hint) => !pathTerms.includes(hint) && !REHYDRATION_STOP_WORDS.has(hint)) ??
    sourceSymbols.find((hint) => !REHYDRATION_STOP_WORDS.has(hint)) ??
    pathTerms.find((hint) => containsIdentifier(lowerText, hint)) ??
    null
  );
}

function containsIdentifier(lowerText: string, hint: string): boolean {
  return findIdentifierIndex(lowerText, hint) !== -1;
}

function findIdentifierIndex(lowerText: string, hint: string): number {
  const match = buildIdentifierPattern(hint).exec(lowerText);
  if (!match || match.index === undefined) return -1;
  return match.index + match[0].length - (match[1]?.length ?? 0);
}

function buildIdentifierPattern(hint: string): RegExp {
  const escapedHint = hint.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9_$])(${escapedHint})(?![a-z0-9_$])`, "i");
}

function buildFocusedExcerpt(text: string, hint: string | null, maxChars: number, focusIndex?: number): string {
  const normalized = text.trim();
  if (normalized.length <= maxChars) return normalized;
  const lower = normalized.toLowerCase();
  const index = hint ? findIdentifierIndex(lower, hint) : focusIndex ?? -1;
  const prefix = index > 0 ? "[truncated]\n" : "";
  const suffix = "\n[truncated]";
  const availableChars = Math.max(1, maxChars - prefix.length - suffix.length);
  if (index === -1) return `${normalized.slice(0, availableChars).trimEnd()}${suffix}`;

  const halfWindow = Math.max(0, Math.floor((availableChars - (hint?.length ?? 0)) / 2));
  const start = Math.max(0, index - halfWindow);
  const end = Math.min(normalized.length, start + availableChars);
  const excerpt = normalized.slice(start, end).trim();
  return `${start > 0 ? "[truncated]\n" : ""}${excerpt}${end < normalized.length ? suffix : ""}`;
}

function estimateTokens(text: string): number {
  return Math.max(0, Math.round(text.length / 4));
}

function checkChunkFreshness(
  chunk: Pick<ContextChunk, "path" | "lineStart" | "lineEnd" | "hash">,
  workingDirectory: string | undefined
): "fresh" | "stale" | "unavailable" {
  if (!workingDirectory) return "fresh";

  const workdir = path.resolve(workingDirectory);
  const absolutePath = path.resolve(workdir, chunk.path);
  if (absolutePath !== workdir && !absolutePath.startsWith(`${workdir}${path.sep}`)) {
    return "unavailable";
  }

  try {
    statSync(absolutePath);
    const text = readFileSync(absolutePath, "utf8");
    const lines = splitLines(text);
    const selected = lines.slice(chunk.lineStart - 1, chunk.lineEnd).join("");
    return chunkHash(chunk.path, chunk.lineStart, selected) === chunk.hash ? "fresh" : "stale";
  } catch {
    return "unavailable";
  }
}

function splitLines(text: string): string[] {
  const lines = text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) ?? [];
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function chunkHash(chunkPath: string, lineStart: number, text: string): string {
  return createHash("sha256").update(`${chunkPath}:${lineStart}:${text}`).digest("hex");
}

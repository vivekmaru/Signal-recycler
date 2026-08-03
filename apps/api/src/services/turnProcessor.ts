import {
  type AgentAdapter as AgentAdapterId,
  type CandidateRule,
  type MemoryRecord
} from "@signal-recycler/shared";
import { classifyTurn } from "../classifier.js";
import { type SignalRecyclerStore } from "../store.js";
import { type AgentAdapter, type AgentRunResult, type CodexRunner } from "../types.js";
import { buildContextEnvelope } from "./contextEnvelope.js";
import { type AgentAdapterRegistry } from "./agentAdapters.js";
import { createMockAdapter } from "./mockAdapter.js";
import { type ContextIndexStore } from "./contextIndexStore.js";
import { capturePreRunFileStatuses, recordFileChangeArtifactsFromItems } from "./fileChangeArtifacts.js";

export type ProcessTurnInput = {
  store: SignalRecyclerStore;
  codexRunner: CodexRunner;
  projectId: string;
  sessionId: string;
  prompt: string;
  adapter?: AgentAdapterId;
  memoryMode?: "with_memory" | "without_memory";
  learningMode?: "enabled" | "disabled";
  agentAdapterRegistry?: AgentAdapterRegistry;
  contextIndexStore?: ContextIndexStore;
  getContextIndexStore?: () => ContextIndexStore | null;
  workingDirectory?: string;
  classifyTitle?: string;
};

export async function processTurn(input: ProcessTurnInput): Promise<{
  finalResponse: string;
  items: unknown[];
  fileChangeArtifacts: NonNullable<AgentRunResult["fileChangeArtifacts"]>;
  candidateRules: ReturnType<SignalRecyclerStore["listRules"]>;
}> {
  const shouldCaptureFileArtifacts = shouldCaptureFileChangeArtifacts(input);
  const preRunStatuses = shouldCaptureFileArtifacts
    ? await capturePreRunFileStatuses(input.workingDirectory)
    : undefined;
  const turn = await runTurn(input);

  const codexEvent = input.store.createEvent({
    sessionId: input.sessionId,
    category: "codex_event",
    title: "Codex response",
    body: turn.finalResponse,
    metadata: { items: turn.items.length }
  });
  const fileChangeArtifacts = shouldCaptureFileArtifacts && isOwnedSessionAdapter(turn.adapter)
    ? await recordFileChangeArtifactsFromItems({
        store: input.store,
        sessionId: input.sessionId,
        adapter: turn.adapter,
        workingDirectory: input.workingDirectory,
        items: turn.items,
        ...(preRunStatuses ? { preRunStatuses } : {})
      })
    : [];

  if (input.learningMode === "disabled") {
    return { finalResponse: turn.finalResponse, items: turn.items, fileChangeArtifacts, candidateRules: [] };
  }

  const classification = await classifyTurn({
    prompt: input.prompt,
    finalResponse: turn.finalResponse,
    items: turn.items
  });

  input.store.createEvent({
    sessionId: input.sessionId,
    category: "classifier_result",
    title: input.classifyTitle ?? "Mark and distill complete",
    body: `${classification.signal.length} signal, ${classification.noise.length} noise, ${classification.failure.length} failure`,
    metadata: classification
  });

  const approvedMemories = input.store.listApprovedRules(input.projectId);
  const newCandidates = classification.candidateRules.filter(
    (candidate) => !isCoveredByApprovedMemory(candidate, approvedMemories)
  );

  const candidateRules = newCandidates.map((candidate) => {
    let rule = input.store.createRuleCandidate({
      projectId: input.projectId,
      category: candidate.category,
      rule: candidate.rule,
      reason: candidate.reason,
      sourceEventId: codexEvent.id,
      source: { kind: "event", sessionId: input.sessionId, eventId: codexEvent.id },
      confidence: candidate.confidence,
      memoryType: "rule",
      scope: { type: "project", value: null },
      syncStatus: "local"
    });

    input.store.createEvent({
      sessionId: input.sessionId,
      category: "rule_candidate",
      title: "Rule candidate created",
      body: candidate.rule,
      metadata: {
        ruleId: rule.id,
        reason: candidate.reason,
        category: candidate.category,
        confidence: candidate.confidence
      }
    });

    if (candidate.confidence === "high") {
      rule = input.store.approveRule(rule.id);
      input.store.createEvent({
        sessionId: input.sessionId,
        category: "rule_auto_approved",
        title: "Rule auto-approved",
        body: candidate.rule,
        metadata: {
          ruleId: rule.id,
          confidence: candidate.confidence,
          category: candidate.category
        }
      });
    }

    return rule;
  });

  return { finalResponse: turn.finalResponse, items: turn.items, fileChangeArtifacts, candidateRules };
}

async function runTurn(
  input: ProcessTurnInput
): Promise<AgentRunResult & { adapter: Exclude<AgentAdapterId, "default"> }> {
  if (input.agentAdapterRegistry) {
    const adapter = input.agentAdapterRegistry.resolve(input.adapter ?? "default");
    return runAgentAdapter(input, adapter);
  }

  switch (input.adapter) {
    case undefined:
    case "default":
    case "codex_sdk":
      return {
        ...(await input.codexRunner.run({
          sessionId: input.sessionId,
          prompt: input.prompt,
          ...(input.workingDirectory ? { workingDirectory: input.workingDirectory } : {})
        })),
        adapter: "codex_sdk"
      };
    case "mock":
      return runAgentAdapter(input, createMockAdapter());
    case "codex_cli":
      throw new Error("Agent adapter is not configured: codex_cli");
  }

  const unhandledAdapter: never = input.adapter;
  throw new Error(`Agent adapter is not configured: ${unhandledAdapter}`);
}

async function runAgentAdapter(
  input: ProcessTurnInput,
  adapter: AgentAdapter
): Promise<AgentRunResult & { adapter: Exclude<AgentAdapterId, "default"> }> {
  const usesMemoryEnvelope = input.memoryMode !== "without_memory" && shouldBuildContextEnvelope(adapter);
  const contextIndexStore = usesMemoryEnvelope
    ? input.contextIndexStore ?? input.getContextIndexStore?.() ?? null
    : null;
  const prompt = usesMemoryEnvelope
    ? buildContextEnvelope({
        store: input.store,
        projectId: input.projectId,
        sessionId: input.sessionId,
        adapter: adapter.id,
        prompt: input.prompt,
        ...(input.workingDirectory ? { workingDirectory: input.workingDirectory } : {}),
        ...readSourceContextEnvelopeConfig(),
        ...(contextIndexStore ? { contextIndexStore } : {})
      }).prompt
    : input.prompt;

  return {
    ...(await adapter.run({
      sessionId: input.sessionId,
      prompt,
      ...(input.workingDirectory ? { workingDirectory: input.workingDirectory } : {})
    })),
    adapter: adapter.id
  };
}

function shouldBuildContextEnvelope(adapter: AgentAdapter): boolean {
  return adapter.id === "mock" || adapter.id === "codex_cli";
}

function isOwnedSessionAdapter(adapter: Exclude<AgentAdapterId, "default">): boolean {
  return adapter === "mock" || adapter === "codex_cli";
}

function shouldCaptureFileChangeArtifacts(input: ProcessTurnInput): boolean {
  if (input.agentAdapterRegistry) {
    return isOwnedSessionAdapter(input.agentAdapterRegistry.resolve(input.adapter ?? "default").id);
  }

  return input.adapter === "mock" || input.adapter === "codex_cli";
}

function readSourceContextEnvelopeConfig(): {
  contextLimit?: number;
  contextMinScore?: number;
  contextMaxChunkChars?: number;
  contextMaxTotalChars?: number;
  contextRehydrationMaxChars?: number;
} {
  return {
    ...optionalPositiveInteger("SIGNAL_RECYCLER_CONTEXT_LIMIT", process.env.SIGNAL_RECYCLER_CONTEXT_LIMIT),
    ...optionalNonnegativeNumber("SIGNAL_RECYCLER_CONTEXT_MIN_SCORE", process.env.SIGNAL_RECYCLER_CONTEXT_MIN_SCORE),
    ...optionalPositiveInteger(
      "SIGNAL_RECYCLER_CONTEXT_CHUNK_CHAR_LIMIT",
      process.env.SIGNAL_RECYCLER_CONTEXT_CHUNK_CHAR_LIMIT
    ),
    ...optionalPositiveInteger(
      "SIGNAL_RECYCLER_CONTEXT_TOTAL_CHAR_LIMIT",
      process.env.SIGNAL_RECYCLER_CONTEXT_TOTAL_CHAR_LIMIT
    ),
    ...optionalPositiveInteger(
      "SIGNAL_RECYCLER_CONTEXT_REHYDRATION_CHAR_LIMIT",
      process.env.SIGNAL_RECYCLER_CONTEXT_REHYDRATION_CHAR_LIMIT
    )
  };
}

function optionalPositiveInteger(key: string, value: string | undefined) {
  if (value === undefined) return {};
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return {};
  const normalized = Math.floor(parsed);
  switch (key) {
    case "SIGNAL_RECYCLER_CONTEXT_LIMIT":
      return { contextLimit: normalized };
    case "SIGNAL_RECYCLER_CONTEXT_CHUNK_CHAR_LIMIT":
      return { contextMaxChunkChars: normalized };
    case "SIGNAL_RECYCLER_CONTEXT_TOTAL_CHAR_LIMIT":
      return { contextMaxTotalChars: normalized };
    case "SIGNAL_RECYCLER_CONTEXT_REHYDRATION_CHAR_LIMIT":
      return { contextRehydrationMaxChars: normalized };
    default:
      return {};
  }
}

function optionalNonnegativeNumber(key: string, value: string | undefined) {
  if (value === undefined) return {};
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return {};
  if (key === "SIGNAL_RECYCLER_CONTEXT_MIN_SCORE") return { contextMinScore: parsed };
  return {};
}

function isCoveredByApprovedMemory(candidate: CandidateRule, memories: MemoryRecord[]): boolean {
  const candidateRule = normalizeMemoryText(candidate.rule);
  const candidateReason = normalizeMemoryText(candidate.reason);
  const candidateCorrection = commandCorrection(candidate.rule);

  return memories.some((memory) => {
    const memoryRule = normalizeMemoryText(memory.rule);
    if (candidateRule === memoryRule) return true;
    if (candidateReason.includes(memoryRule)) return true;

    const memoryCorrection = commandCorrection(memory.rule);
    return (
      candidateCorrection !== null &&
      memoryCorrection !== null &&
      candidateCorrection.preferred === memoryCorrection.preferred &&
      candidateCorrection.rejected === memoryCorrection.rejected
    );
  });
}

function normalizeMemoryText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[`'"]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function commandCorrection(value: string): { preferred: string; rejected: string } | null {
  const match = normalizeMemoryText(value).match(
    /\buse\s+(\w[\w.-]*)(?:\s+\w[\w.-]*)?\s+instead\s+of\s+(\w[\w.-]*)/
  );
  if (!match?.[1] || !match[2]) return null;
  return { preferred: match[1], rejected: match[2] };
}

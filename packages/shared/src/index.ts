import { z } from "zod";

export const ruleStatusSchema = z.enum(["pending", "approved", "rejected"]);
export type RuleStatus = z.infer<typeof ruleStatusSchema>;

export const memoryStatusSchema = ruleStatusSchema;
export type MemoryStatus = z.infer<typeof memoryStatusSchema>;

export const memoryTypeSchema = z.enum([
  "rule",
  "preference",
  "project_fact",
  "command_convention",
  "source_derived",
  "synced_file"
]);
export type MemoryType = z.infer<typeof memoryTypeSchema>;

export const memoryConfidenceSchema = z.enum(["high", "medium", "low"]);
export type MemoryConfidence = z.infer<typeof memoryConfidenceSchema>;

export const memorySyncStatusSchema = z.enum(["local", "imported", "exported", "synced"]);
export type MemorySyncStatus = z.infer<typeof memorySyncStatusSchema>;

export const memoryScopeSchema = z.object({
  type: z.enum(["project", "repo_path", "package", "file", "agent", "user"]),
  value: z.string().nullable()
});
export type MemoryScope = z.infer<typeof memoryScopeSchema>;

export const memorySourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("manual"),
    author: z.string().min(1)
  }),
  z.object({
    kind: z.literal("event"),
    sessionId: z.string().min(1),
    eventId: z.string().min(1)
  }),
  z.object({
    kind: z.literal("synced_file"),
    path: z.enum(["AGENTS.md", "CLAUDE.md"]),
    section: z.string().nullable()
  }),
  z.object({
    kind: z.literal("import"),
    label: z.string().min(1)
  }),
  z.object({
    kind: z.literal("source_chunk"),
    path: z.string().min(1),
    lineStart: z.number().int().positive().nullable(),
    lineEnd: z.number().int().positive().nullable()
  })
]);
export type MemorySource = z.infer<typeof memorySourceSchema>;

export const eventCategorySchema = z.enum([
  "codex_event",
  "proxy_request",
  "compression_result",
  "classifier_result",
  "rule_candidate",
  "rule_auto_approved",
  "memory_injection",
  "memory_retrieval",
  "context_retrieval",
  "context_injection",
  "context_rehydration",
  "file_change_artifact"
]);
export type EventCategory = z.infer<typeof eventCategorySchema>;

export const memoryRecordSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  status: memoryStatusSchema,
  category: z.string(),
  rule: z.string(),
  reason: z.string(),
  sourceEventId: z.string().nullable(),
  createdAt: z.string(),
  approvedAt: z.string().nullable(),
  memoryType: memoryTypeSchema,
  scope: memoryScopeSchema,
  source: memorySourceSchema,
  confidence: memoryConfidenceSchema,
  lastUsedAt: z.string().nullable(),
  supersededBy: z.string().nullable(),
  syncStatus: memorySyncStatusSchema,
  updatedAt: z.string()
});
export type MemoryRecord = z.infer<typeof memoryRecordSchema>;

export const ruleSchema = memoryRecordSchema;
export type PlaybookRule = MemoryRecord;

export const sessionSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  createdAt: z.string()
});
export type SessionRecord = z.infer<typeof sessionSchema>;

export const eventSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  category: eventCategorySchema,
  title: z.string(),
  body: z.string(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string()
});
export type TimelineEvent = z.infer<typeof eventSchema>;

export const memoryUsageSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  memoryId: z.string(),
  sessionId: z.string(),
  eventId: z.string(),
  adapter: z.string(),
  reason: z.string(),
  injectedAt: z.string()
});
export type MemoryUsage = z.infer<typeof memoryUsageSchema>;

export const agentAdapterSchema = z.enum(["default", "mock", "codex_sdk", "codex_cli"]);
export type AgentAdapter = z.infer<typeof agentAdapterSchema>;

export const memoryRetrievalDecisionSchema = z.object({
  memoryId: z.string(),
  rank: z.number().int().positive().nullable(),
  score: z.number(),
  reason: z.string(),
  category: z.string(),
  memoryType: memoryTypeSchema,
  scope: memoryScopeSchema,
  source: memorySourceSchema
});
export type MemoryRetrievalDecision = z.infer<typeof memoryRetrievalDecisionSchema>;

export const skippedMemorySchema = z.object({
  memoryId: z.string(),
  reason: z.enum(["not_approved", "superseded", "scope_mismatch", "not_relevant", "cross_project"])
});
export type SkippedMemory = z.infer<typeof skippedMemorySchema>;

export const memoryRetrievalResultSchema = z.object({
  query: z.string(),
  selected: z.array(memoryRetrievalDecisionSchema),
  skipped: z.array(skippedMemorySchema),
  metrics: z.object({
    approvedMemories: z.number().int().nonnegative(),
    selectedMemories: z.number().int().nonnegative(),
    skippedMemories: z.number().int().nonnegative(),
    limit: z.number().int().positive()
  })
});
export type MemoryRetrievalResult = z.infer<typeof memoryRetrievalResultSchema>;

export const contextSourceTypeSchema = z.enum([
  "docs",
  "agent_instructions",
  "package",
  "source",
  "config",
  "tests"
]);
export type ContextSourceType = z.infer<typeof contextSourceTypeSchema>;

export const contextChunkSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  sourceType: contextSourceTypeSchema,
  path: z.string().min(1),
  lineStart: z.number().int().positive(),
  lineEnd: z.number().int().positive(),
  hash: z.string().min(16),
  mtimeMs: z.number().nonnegative(),
  sizeBytes: z.number().int().nonnegative(),
  text: z.string(),
  indexedAt: z.string()
});
export type ContextChunk = z.infer<typeof contextChunkSchema>;

export const contextIndexStatusSchema = z.object({
  projectId: z.string(),
  workdir: z.string(),
  totalChunks: z.number().int().nonnegative(),
  totalFiles: z.number().int().nonnegative(),
  lastIndexedAt: z.string().nullable(),
  bySourceType: z.array(
    z.object({
      sourceType: contextSourceTypeSchema,
      files: z.number().int().nonnegative(),
      chunks: z.number().int().nonnegative()
    })
  )
});
export type ContextIndexStatus = z.infer<typeof contextIndexStatusSchema>;

export const contextIndexReadinessSchema = z.discriminatedUnion("status", [
  z.object({
    available: z.literal(true),
    status: z.literal("available"),
    error: z.null()
  }),
  z.object({
    available: z.literal(false),
    status: z.literal("unavailable"),
    error: z.object({
      message: z.string().min(1)
    })
  })
]);
export type ContextIndexReadiness = z.infer<typeof contextIndexReadinessSchema>;

export const contextRetrievalRequestSchema = z.object({
  prompt: z.string().min(1),
  limit: z.number().int().positive().max(20).default(8),
  sourceTypes: z.array(contextSourceTypeSchema).optional()
});
export type ContextRetrievalRequest = z.infer<typeof contextRetrievalRequestSchema>;

export const contextRetrievalResultSchema = z.object({
  query: z.string(),
  selected: z.array(
    z.object({
      chunkId: z.string(),
      rank: z.number().int().positive(),
      score: z.number(),
      reason: z.string(),
      sourceType: contextSourceTypeSchema,
      path: z.string(),
      lineStart: z.number().int().positive(),
      lineEnd: z.number().int().positive(),
      hash: z.string()
    })
  ),
  skipped: z.array(
    z.object({
      chunkId: z.string(),
      reason: z.enum([
        "not_relevant",
        "source_type_filter",
        "project_mismatch",
        "score_below_threshold",
        "stale_index",
        "source_unavailable",
        "budget_exceeded"
      ])
    })
  ),
  metrics: z.object({
    indexedChunks: z.number().int().nonnegative(),
    selectedChunks: z.number().int().nonnegative(),
    skippedChunks: z.number().int().nonnegative(),
    limit: z.number().int().positive()
  })
});
export type ContextRetrievalResult = z.infer<typeof contextRetrievalResultSchema>;

export const fileChangeLineSchema = z.object({
  kind: z.enum(["context", "add", "delete"]),
  content: z.string(),
  oldLine: z.number().int().positive().nullable(),
  newLine: z.number().int().positive().nullable()
});
export type FileChangeLine = z.infer<typeof fileChangeLineSchema>;

export const fileChangeHunkSchema = z.object({
  oldStart: z.number().int().nonnegative(),
  oldLines: z.number().int().nonnegative(),
  newStart: z.number().int().nonnegative(),
  newLines: z.number().int().nonnegative(),
  heading: z.string().nullable(),
  lines: z.array(fileChangeLineSchema)
});
export type FileChangeHunk = z.infer<typeof fileChangeHunkSchema>;

export const fileChangeArtifactFileSchema = z.object({
  path: z.string().min(1),
  changeKind: z.enum(["add", "delete", "update", "unknown"]),
  applyStatus: z.enum(["completed", "failed", "unknown"]),
  captureStatus: z.enum(["captured", "unavailable"]),
  statusMessage: z.string().optional(),
  preRunStatus: z.string().nullable(),
  hunks: z.array(fileChangeHunkSchema)
});
export type FileChangeArtifactFile = z.infer<typeof fileChangeArtifactFileSchema>;

export const fileChangeArtifactSchema = z.object({
  kind: z.literal("file_change"),
  schemaVersion: z.literal(1),
  sessionId: z.string().min(1),
  adapter: agentAdapterSchema,
  workdir: z.string().min(1),
  capturedAt: z.string(),
  sourceItemId: z.string().nullable(),
  files: z.array(fileChangeArtifactFileSchema),
  summary: z.object({
    filesChanged: z.number().int().nonnegative(),
    filesWithHunks: z.number().int().nonnegative()
  })
});
export type FileChangeArtifact = z.infer<typeof fileChangeArtifactSchema>;

export const evalStatusSchema = z.enum(["pass", "fail", "warn", "skip"]);
export type EvalStatus = z.infer<typeof evalStatusSchema>;

export const evalMetricSchema = z.object({
  name: z.string().min(1),
  value: z.number(),
  unit: z.string().min(1).optional()
});
export type EvalMetric = z.infer<typeof evalMetricSchema>;

export const evalCaseResultSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: evalStatusSchema,
  summary: z.string(),
  metrics: z.array(evalMetricSchema).optional(),
  details: z.record(z.string(), z.unknown()).optional()
});
export type EvalCaseResult = z.infer<typeof evalCaseResultSchema>;

export const evalSuiteResultSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: evalStatusSchema,
  cases: z.array(evalCaseResultSchema),
  metrics: z.array(evalMetricSchema).optional()
});
export type EvalSuiteResult = z.infer<typeof evalSuiteResultSchema>;

export const evalReportSchema = z.object({
  generatedAt: z.string(),
  mode: z.enum(["local", "live"]),
  status: evalStatusSchema,
  suites: z.array(evalSuiteResultSchema),
  metrics: z.array(evalMetricSchema)
});
export type EvalReport = z.infer<typeof evalReportSchema>;

export type EvalCaseSummary = Omit<EvalCaseResult, "details">;
export type EvalSuiteSummary = Omit<EvalSuiteResult, "cases"> & {
  cases: EvalCaseSummary[];
  metrics: EvalMetric[];
};

export type EvalReportSummary = {
  available: boolean;
  generatedAt: string | null;
  mode: EvalReport["mode"] | null;
  status: EvalStatus | null;
  reportPath: string;
  markdownPath: string;
  metrics: EvalMetric[];
  suites: EvalSuiteSummary[];
};

export const ruleConfidenceSchema = memoryConfidenceSchema;
export type RuleConfidence = MemoryConfidence;

export const candidateRuleSchema = z.object({
  category: z.string().min(2),
  rule: z.string().min(8),
  reason: z.string().min(8),
  confidence: ruleConfidenceSchema.optional().default("medium")
});
export type CandidateRule = z.infer<typeof candidateRuleSchema>;

export const classifierResultSchema = z.object({
  signal: z.array(z.string()),
  noise: z.array(z.string()),
  failure: z.array(z.string()),
  candidateRules: z.array(candidateRuleSchema)
});
export type ClassifierResult = z.infer<typeof classifierResultSchema>;

export const runRequestSchema = z.object({
  prompt: z.string().min(1),
  adapter: agentAdapterSchema.default("default")
});

export const sessionExecutionRequestSchema = z.object({
  adapter: agentAdapterSchema.optional()
});

export const memoryRetrievalRequestSchema = z.object({
  prompt: z.string().min(1),
  limit: z.number().int().positive().max(20).default(5)
});

export const createSessionRequestSchema = z.object({
  title: z.string().min(1).optional()
});

export const createManualMemoryRequestSchema = z.object({
  category: z.string().min(2),
  rule: z.string().min(8),
  reason: z.string().min(8),
  memoryType: memoryTypeSchema.default("rule"),
  scope: memoryScopeSchema.default({ type: "project", value: null })
});

export const createManualRuleRequestSchema = createManualMemoryRequestSchema;

export const createSyncedMemoryRequestSchema = z.object({
  category: z.string().min(2),
  rule: z.string().min(8),
  reason: z.string().min(8),
  path: z.enum(["AGENTS.md", "CLAUDE.md"]),
  section: z.string().nullable().default(null),
  scope: memoryScopeSchema.default({ type: "project", value: null })
});

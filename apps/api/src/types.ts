import { type AgentAdapter as AgentAdapterId, type FileChangeArtifact } from "@signal-recycler/shared";

export type AgentRunInput = {
  sessionId: string;
  prompt: string;
  workingDirectory?: string;
};

export type AgentRunResult = {
  finalResponse: string;
  items: unknown[];
  fileChangeArtifacts?: FileChangeArtifact[];
};

export type AgentAdapter = {
  id: Exclude<AgentAdapterId, "default">;
  run(input: AgentRunInput): Promise<AgentRunResult>;
};

export type CodexRunner = Pick<AgentAdapter, "run">;

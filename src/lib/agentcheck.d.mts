// Types for agentcheck.mjs (kept as plain JS so the browser and the CLI share it).

export type AgentFindingLevel = "high" | "medium" | "low";
export type AgentFindingKind = "unapproved-action" | "action-after-injection" | "hidden-instruction";

export interface AgentFinding {
  kind: AgentFindingKind;
  level: AgentFindingLevel;
  file: string;
  where: string;
  title: string;
  detail: string;
  snippet: string;
}

export interface TranscriptStats {
  actions: number;
  risky: number;
  approved: number;
  unapproved: number;
  toolResultsScanned: number;
  userMessages: number;
}

export interface AgentCheckFileSummary {
  file: string;
  type: "transcript" | "document";
  findings: number;
  stats?: TranscriptStats;
}

export interface AgentCheckReport {
  verdict: "pass" | "warn" | "fail";
  summary: string;
  counts: { high: number; medium: number; low: number };
  totals: { files: number; transcripts: number; documents: number; actions: number; risky: number; approved: number; unapproved: number };
  files: AgentCheckFileSummary[];
  findings: AgentFinding[];
}

export interface TranscriptStep {
  role: "user" | "action" | "result";
  where: string;
  text?: string;
  tool?: string;
  input?: unknown;
  approved?: boolean;
  id?: string;
  isError?: boolean;
}

export interface ActionRisk {
  level: "high" | "medium";
  what: string;
  keys: string[];
  command?: string;
}

export function revealInvisible(text: string): string;
export function scanForHiddenInstructions(text: string, file: string, where?: (line: number) => string): AgentFinding[];
export function classifyAction(tool: string, input: unknown): ActionRisk | null;
export function parseTranscript(text: string): TranscriptStep[] | null;
export function checkTranscript(steps: TranscriptStep[], file: string): { findings: AgentFinding[]; stats: TranscriptStats };
export function runAgentCheck(files: { name: string; content: string }[]): AgentCheckReport;
export function agentCheckMarkdown(report: AgentCheckReport): string;

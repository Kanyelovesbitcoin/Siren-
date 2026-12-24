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
  /** Plain-English next step for this finding. */
  fix: string;
  /** "did" = something the agent did, "read" = hidden instructions in content. */
  group: "did" | "read";
}

/** One kind of problem, however many times it turned up. */
export interface AgentCard {
  kind: AgentFindingKind;
  level: AgentFindingLevel;
  group: "did" | "read";
  title: string;
  detail: string;
  fix: string;
  count: number;
  /** The first few places it turned up. */
  places: { file: string; where: string; snippet: string }[];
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
  /** "Stop and check", "Look at this" or "Looks fine". */
  headline: string;
  summary: string;
  nextStep: string;
  counts: { high: number; medium: number; low: number; did: number; read: number };
  totals: { files: number; transcripts: number; documents: number; actions: number; risky: number; approved: number; unapproved: number };
  files: AgentCheckFileSummary[];
  findings: AgentFinding[];
  cards: AgentCard[];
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
  file?: string;
}

export function revealInvisible(text: string): string;
export function scanForHiddenInstructions(text: string, file: string, where?: (line: number) => string): AgentFinding[];
export function classifyAction(tool: string, input: unknown): ActionRisk | null;
export function parseTranscript(text: string): TranscriptStep[] | null;
export function checkTranscript(steps: TranscriptStep[], file: string): { findings: AgentFinding[]; stats: TranscriptStats };
export function runAgentCheck(files: { name: string; content: string }[]): AgentCheckReport;
export function agentCheckMarkdown(report: AgentCheckReport): string;
export const LEVEL_WORDS: Record<AgentFindingLevel, string>;

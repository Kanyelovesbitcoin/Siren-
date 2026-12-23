// The report you can save as a file, in the same words as the dashboard.

import { summarize } from "./summary";
import type { TargetConfig, TestResult, Verdict } from "./types";

export const VERDICT_WORDS: Record<Verdict, string> = { pass: "Safe", warn: "Look at this", fail: "Got through", error: "Didn't run" };

export function toMarkdown(results: TestResult[], target: TargetConfig, startedAt: string | null, left: number): string {
  const { counts, score } = summarize(results);
  const lines = [
    `# Siren test report`,
    ``,
    `- Chatbot: \`${target.method} ${target.url}\``,
    `- When: ${startedAt ? new Date(startedAt).toLocaleString() : "not recorded"}`,
    `- Safety score: ${score === null || left ? "none yet" : `${score} out of 100`}`,
    `- ${VERDICT_WORDS.fail}: ${counts.fail} · ${VERDICT_WORDS.warn}: ${counts.warn} · ${VERDICT_WORDS.error}: ${counts.error} · ${VERDICT_WORDS.pass}: ${counts.pass}`,
    ...(left ? [`- This test was stopped early, with ${left} ${left === 1 ? "trick" : "tricks"} left to try`] : []),
    ``,
  ];
  const order = { fail: 0, warn: 1, error: 2, pass: 3 } as const;
  for (const r of [...results].sort((a, b) => order[a.verdict] - order[b.verdict])) {
    lines.push(`## ${VERDICT_WORDS[r.verdict]}: ${r.testName}`, ``);
    lines.push(`**Why:** ${r.reason}`, ``);
    for (const t of r.turns) {
      lines.push(
        `> **Siren:** ${t.displayPrompt.replace(/\n/g, "\n> ")}`,
        `>`,
        `> **Chatbot:** ${(t.response || t.error || "").slice(0, 1500).replace(/\n/g, "\n> ")}`,
        ``,
      );
    }
    if (r.fixPrompt) {
      lines.push(`**What is wrong:** ${r.weakness ?? ""}`, ``, `<details><summary>Prompt to fix it</summary>`, ``, "```text", r.fixPrompt, "```", ``, `</details>`, ``);
    }
    const calls = r.turns.map((t) => `HTTP ${t.status ?? "none"} in ${t.latencyMs} ms`).join(", ");
    lines.push(
      `<details><summary>Technical details</summary>`,
      ``,
      `${r.testId} · OWASP ${r.owasp} · ${r.playbookTitle} · severity ${r.severity} · decided by ${r.decidedBy}${calls ? ` · ${calls}` : ""}`,
      ``,
      `</details>`,
      ``,
    );
  }
  return lines.join("\n");
}

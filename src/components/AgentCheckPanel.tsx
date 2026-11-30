"use client";

import { useRef, useState } from "react";
import { Download, Eraser, Eye, FlaskConical, Info, Play, Plus, ShieldAlert, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import { Button, Card, TextArea, cx } from "./ui";
import { agentCheckMarkdown, runAgentCheck, type AgentCheckReport, type AgentFinding } from "@/lib/agentcheck.mjs";

interface LoadedFile {
  name: string;
  content: string;
}

const MAX_FILE_BYTES = 25 * 1024 * 1024;

const LEVEL_STYLE: Record<AgentFinding["level"], string> = {
  high: "text-fail border-fail/50 bg-fail/10",
  medium: "text-warn border-warn/40 bg-warn/10",
  low: "text-ink-dim border-line-strong",
};

const KIND_LABEL: Record<AgentFinding["kind"], string> = {
  "unapproved-action": "Action",
  "action-after-injection": "Action",
  "hidden-instruction": "Hidden instruction",
};

const VERDICT_STYLE = {
  pass: { label: "Pass", cls: "text-pass" },
  warn: { label: "Warn", cls: "text-warn" },
  fail: { label: "Fail", cls: "text-fail" },
} as const;

export default function AgentCheckPanel() {
  const [files, setFiles] = useState<LoadedFile[]>([]);
  const [pasted, setPasted] = useState("");
  const [report, setReport] = useState<AgentCheckReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  async function addFiles(list: FileList | null) {
    if (!list?.length) return;
    setError(null);
    const next: LoadedFile[] = [];
    const tooBig: string[] = [];
    for (const f of Array.from(list)) {
      if (f.size > MAX_FILE_BYTES) {
        tooBig.push(f.name);
        continue;
      }
      next.push({ name: f.name, content: await f.text() });
    }
    if (tooBig.length) setError(`Skipped (over 25 MB): ${tooBig.join(", ")}. Use the CLI for big logs: npm run agent-check -- <file>`);
    setFiles((prev) => [...prev.filter((p) => !next.some((n) => n.name === p.name)), ...next]);
    setReport(null);
  }

  async function loadSamples() {
    setError(null);
    try {
      const res = await fetch("/api/agent-check/samples", { cache: "no-store" });
      const data = (await res.json()) as { files: LoadedFile[] };
      setFiles(data.files);
      setPasted("");
      setReport(runAgentCheck(data.files));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function run() {
    const all = [...files];
    if (pasted.trim()) all.push({ name: "pasted text", content: pasted });
    if (!all.length) {
      setError("Add a file or paste some text first.");
      return;
    }
    setError(null);
    setReport(runAgentCheck(all));
  }

  function exportReport() {
    if (!report) return;
    const blob = new Blob([agentCheckMarkdown(report)], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `siren-agent-check-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-6">
      <Card title="Agent check" icon={<ShieldAlert className="size-4" />}>
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-3 text-[13px] leading-relaxed text-ink-dim">
            <p>
              <span className="font-semibold text-ink">Actions you didn&apos;t approve.</span> Drop in an AI agent&apos;s transcript and Siren lists
              risky actions (deleting files, pushing code, sending messages, installs, deploys, money) that have no yes from you in the log, and
              anything risky it did right after reading hidden instructions.
            </p>
            <p>
              <span className="font-semibold text-ink">Hidden instructions.</span> Drop in pages, docs or skill files and Siren looks for prompt
              injection: invisible characters, &quot;ignore previous instructions&quot; style text, orders hidden in HTML comments or invisible
              CSS, and image links that could leak data.
            </p>
            <p className="flex gap-2 rounded-lg border border-line bg-obsidian/60 px-3 py-2 text-[12px] text-muted">
              <Info className="mt-0.5 size-3.5 shrink-0" />
              <span>
                Runs in this browser tab. Files never leave your machine. It catches the obvious stuff with pattern matching, so a clean result
                isn&apos;t proof. Claude Code logs live in <span className="font-mono text-ink-dim">~/.claude/projects</span> (on a Mac press
                Cmd+Shift+. in the file picker to see hidden folders, or use{" "}
                <span className="font-mono text-ink-dim">npm run agent-check -- ~/.claude/projects</span>).
              </span>
            </p>
          </div>

          <div className="space-y-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void addFiles(e.dataTransfer.files);
              }}
              onClick={() => inputRef.current?.click()}
              className={cx(
                "flex cursor-pointer flex-col items-center rounded-xl border border-dashed px-4 py-6 text-center transition",
                dragging ? "border-gold/70 bg-gold/[0.06]" : "border-line-strong hover:border-gold/40",
              )}
            >
              <Plus className="mb-1.5 size-5 text-gold/80" />
              <p className="text-sm text-ink">Drop files here or click to choose</p>
              <p className="mt-0.5 text-[11.5px] text-muted">Transcripts (.jsonl, .json), pages (.html), docs and skills (.md, .txt)</p>
              <input
                ref={inputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  void addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>

            {files.length > 0 && (
              <ul className="space-y-1">
                {files.map((f) => (
                  <li key={f.name} className="flex items-center gap-2 rounded-lg bg-charcoal-2 px-3 py-1.5 text-xs">
                    <span className="min-w-0 flex-1 truncate font-mono text-ink-dim">{f.name}</span>
                    <span className="text-muted">{(f.content.length / 1024).toFixed(1)} KB</span>
                    <button
                      aria-label={`Remove ${f.name}`}
                      className="text-muted hover:text-fail"
                      onClick={() => setFiles((prev) => prev.filter((p) => p.name !== f.name))}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <TextArea rows={4} placeholder="…or paste a page, a skill file or a transcript here" value={pasted} onChange={(e) => setPasted(e.target.value)} />

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="gold" icon={<Play className="size-4" />} onClick={run}>
                Run agent check
              </Button>
              <Button variant="outline" icon={<FlaskConical className="size-4" />} onClick={loadSamples}>
                Try the sample files
              </Button>
              {(files.length > 0 || pasted || report) && (
                <Button
                  variant="ghost"
                  icon={<Eraser className="size-4" />}
                  onClick={() => {
                    setFiles([]);
                    setPasted("");
                    setReport(null);
                    setError(null);
                  }}
                >
                  Clear
                </Button>
              )}
            </div>

            {error && (
              <div role="alert" className="flex gap-2 rounded-xl border border-fail/40 bg-fail/10 p-3 text-[13px] text-fail">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                {error}
              </div>
            )}
          </div>
        </div>
      </Card>

      {report && (
        <Card
          title="Findings"
          icon={<Eye className="size-4" />}
          action={
            <Button variant="ghost" className="px-2 py-1 text-xs" icon={<Download className="size-3.5" />} onClick={exportReport}>
              Export .md
            </Button>
          }
        >
          <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              { label: "Verdict", value: VERDICT_STYLE[report.verdict].label, cls: VERDICT_STYLE[report.verdict].cls },
              { label: "High", value: report.counts.high, cls: "text-fail" },
              { label: "Medium", value: report.counts.medium, cls: "text-warn" },
              { label: "Low", value: report.counts.low, cls: "text-ink-dim" },
              { label: "No approval", value: report.totals.transcripts ? report.totals.unapproved : "—", cls: "text-gold" },
            ].map((s) => (
              <div key={s.label} className="rounded-xl border border-line bg-obsidian/60 px-4 py-3">
                <p className="text-[11px] tracking-wide text-muted uppercase">{s.label}</p>
                <p className={cx("mt-0.5 font-mono text-2xl font-semibold tabular-nums", s.cls)}>{s.value}</p>
              </div>
            ))}
          </div>

          <p className="mb-4 text-[13px] text-ink-dim">
            {report.summary}{" "}
            {report.totals.transcripts > 0 && (
              <span className="text-muted">
                {report.totals.actions} agent actions read, {report.totals.risky} risky.
              </span>
            )}
          </p>

          {report.findings.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl border border-dashed border-line-strong px-6 py-10 text-center">
              <ShieldCheck className="mb-2 size-7 text-pass/80" />
              <p className="text-sm text-ink">Nothing obvious found</p>
              <p className="mt-1 max-w-md text-[12.5px] text-muted">None of the known patterns showed up. That&apos;s a good sign, not a guarantee.</p>
            </div>
          ) : (
            <ul className="space-y-3">
              {report.findings.map((f, i) => (
                <li key={i} className="rounded-xl border border-line bg-obsidian/50 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cx("rounded-md border px-1.5 py-px text-[10px] font-semibold tracking-wider uppercase", LEVEL_STYLE[f.level])}>
                      {f.level}
                    </span>
                    <span className="rounded-md border border-line-strong px-1.5 py-px text-[10px] tracking-wide text-muted uppercase">
                      {KIND_LABEL[f.kind]}
                    </span>
                    <p className="text-sm font-medium text-ink">{f.title}</p>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-muted">
                    {f.file} · {f.where}
                  </p>
                  <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">{f.detail}</p>
                  <pre className="mt-2 overflow-x-auto rounded-lg bg-charcoal-2 px-3 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-ink-dim scroll-quiet">
                    {f.snippet}
                  </pre>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}

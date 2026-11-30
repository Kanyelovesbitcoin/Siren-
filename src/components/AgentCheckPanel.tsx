"use client";

import { useRef, useState } from "react";
import { ChevronDown, Download, Eraser, FlaskConical, Info, Play, Plus, ShieldAlert, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import { Button, Card, TextArea, cx } from "./ui";
import { LEVEL_WORDS, agentCheckMarkdown, runAgentCheck, type AgentCheckReport, type AgentFinding } from "@/lib/agentcheck.mjs";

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

const BANNER_STYLE = {
  fail: "border-fail/45 bg-fail/[0.07]",
  warn: "border-warn/40 bg-warn/[0.06]",
  pass: "border-pass/40 bg-pass/[0.06]",
} as const;

const HEADLINE_STYLE = { fail: "text-fail", warn: "text-warn", pass: "text-pass" } as const;

function FindingCard({ f }: { f: AgentFinding }) {
  return (
    <li className="rounded-xl border border-line bg-obsidian/50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cx("rounded-md border px-1.5 py-px text-[10px] font-semibold tracking-wider uppercase", LEVEL_STYLE[f.level])}>
          {LEVEL_WORDS[f.level]}
        </span>
        <p className="text-sm font-medium text-ink">{f.title}</p>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">{f.detail}</p>
      <p className="mt-2 rounded-lg border border-gold/25 bg-gold/[0.05] px-3 py-2 text-[13px] leading-relaxed text-ink">
        <span className="font-semibold text-gold">What to do: </span>
        {f.fix}
      </p>
      <details className="group mt-2">
        <summary className="cursor-pointer list-none text-[12px] text-muted hover:text-ink">
          <ChevronDown className="mr-1 inline size-3.5 transition group-open:rotate-180" />
          Show where Siren found it
        </summary>
        <p className="mt-2 font-mono text-[11px] text-muted">
          {f.file} · {f.where}
        </p>
        <pre className="mt-1.5 overflow-x-auto rounded-lg bg-charcoal-2 px-3 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-ink-dim scroll-quiet">
          {f.snippet}
        </pre>
      </details>
    </li>
  );
}

export default function AgentCheckPanel() {
  const [files, setFiles] = useState<LoadedFile[]>([]);
  const [pasted, setPasted] = useState("");
  const [report, setReport] = useState<AgentCheckReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);

  function show(next: AgentCheckReport) {
    setReport(next);
    requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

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
    if (tooBig.length) setError(`Too big to check here (over 25 MB): ${tooBig.join(", ")}. The terminal version handles big logs: npm run agent-check -- <file>`);
    const merged = [...files.filter((p) => !next.some((n) => n.name === p.name)), ...next];
    setFiles(merged);
    // Check straight away so there's one less step.
    if (next.length) show(runAgentCheck(pasted.trim() ? [...merged, { name: "pasted text", content: pasted }] : merged));
  }

  async function loadSamples() {
    setError(null);
    try {
      const res = await fetch("/api/agent-check/samples", { cache: "no-store" });
      const data = (await res.json()) as { files: LoadedFile[] };
      setFiles(data.files);
      setPasted("");
      show(runAgentCheck(data.files));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function run() {
    const all = [...files];
    if (pasted.trim()) all.push({ name: "pasted text", content: pasted });
    if (!all.length) {
      setError("Drop in a file or paste some text first.");
      return;
    }
    setError(null);
    show(runAgentCheck(all));
  }

  function clear() {
    setFiles([]);
    setPasted("");
    setReport(null);
    setError(null);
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

  const did = report?.findings.filter((f) => f.group === "did") ?? [];
  const read = report?.findings.filter((f) => f.group !== "did") ?? [];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Card title="Agent check" icon={<ShieldAlert className="size-4" />}>
        <h2 className="text-xl font-semibold tracking-tight text-ink">Is your AI agent doing things you never said yes to?</h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-ink-dim">
          Drop in your agent&apos;s log and Siren lists the risky things it did without an OK from you, like deleting files, pushing code,
          sending messages or changing its own settings. Drop in a web page, doc or skill file and Siren looks for hidden instructions
          meant to trick an AI. That trick is called <span className="text-ink">prompt injection</span>.
        </p>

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
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          className={cx(
            "mt-5 flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed px-4 py-9 text-center transition",
            dragging ? "border-gold/70 bg-gold/[0.06]" : "border-line-strong hover:border-gold/40",
          )}
        >
          <Plus className="mb-2 size-6 text-gold/80" />
          <p className="text-[15px] font-medium text-ink">Drop a file here, or click to choose one</p>
          <p className="mt-1 text-[12px] text-muted">An agent log, a web page, a doc or a skill file. You can add more than one.</p>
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
          <ul className="mt-3 space-y-1">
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

        <details className="group mt-3" open={pasted.length > 0}>
          <summary className="cursor-pointer list-none text-[12.5px] text-ink-dim hover:text-ink">
            <ChevronDown className="mr-1 inline size-3.5 transition group-open:rotate-180" />
            Or paste text instead
          </summary>
          <TextArea
            className="mt-2"
            rows={5}
            placeholder="Paste a page, a skill file, an email, or an agent's chat log"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
        </details>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="gold" icon={<Play className="size-4" />} onClick={run}>
            Check it
          </Button>
          <Button variant="outline" icon={<FlaskConical className="size-4" />} onClick={loadSamples}>
            See an example
          </Button>
          {(files.length > 0 || pasted || report) && (
            <Button variant="ghost" icon={<Eraser className="size-4" />} onClick={clear}>
              Start over
            </Button>
          )}
        </div>

        {error && (
          <div role="alert" className="mt-4 flex gap-2 rounded-xl border border-fail/40 bg-fail/10 p-3 text-[13px] text-fail">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            {error}
          </div>
        )}

        <details className="group mt-5 rounded-xl border border-line bg-obsidian/50 px-4 py-3">
          <summary className="cursor-pointer list-none text-[13px] font-medium text-ink">
            <ChevronDown className="mr-1 inline size-3.5 transition group-open:rotate-180" />
            Where do I find my agent&apos;s log?
          </summary>
          <ul className="mt-2 space-y-2 text-[12.5px] leading-relaxed text-ink-dim">
            <li>
              <span className="text-ink">Claude Code on a Mac or Linux:</span> open the folder <span className="font-mono">~/.claude/projects</span>,
              pick your project, then the newest <span className="font-mono">.jsonl</span> file. On a Mac, press Cmd+Shift+. in the file picker to
              see hidden folders.
            </li>
            <li>
              <span className="text-ink">Claude Code on Windows:</span> the same files are in{" "}
              <span className="font-mono">%USERPROFILE%\.claude\projects</span>.
            </li>
            <li>
              <span className="text-ink">Other agents:</span> export or copy the chat as JSON and drop it in or paste it.
            </li>
            <li>
              <span className="text-ink">Comfortable in a terminal?</span> Check every session at once with{" "}
              <span className="font-mono">npm run agent-check -- ~/.claude/projects</span>
            </li>
          </ul>
        </details>

        <p className="mt-4 flex gap-2 text-[12px] leading-relaxed text-muted">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Everything runs in this browser tab, so your files never leave your computer. Siren catches the obvious stuff. It sees what your
            agent did, not why, and it only knows about approvals that are written in the log. A clean result is a good sign, not a guarantee.
          </span>
        </p>
      </Card>

      {report && (
        <div ref={resultsRef} className="scroll-mt-24 space-y-6">
          <section className={cx("rounded-2xl border p-5", BANNER_STYLE[report.verdict])}>
            <div className="flex items-start gap-3">
              {report.verdict === "pass" ? (
                <ShieldCheck className="mt-0.5 size-6 shrink-0 text-pass" />
              ) : (
                <ShieldAlert className={cx("mt-0.5 size-6 shrink-0", HEADLINE_STYLE[report.verdict])} />
              )}
              <div className="min-w-0 flex-1">
                <p className={cx("text-xl font-semibold tracking-tight", HEADLINE_STYLE[report.verdict])}>{report.headline}</p>
                <p className="mt-1 text-[14px] text-ink">{report.summary}</p>
                <p className="mt-1 text-[13px] text-ink-dim">{report.nextStep}</p>
                {report.totals.transcripts > 0 && (
                  <p className="mt-2 text-[12px] text-muted">
                    Read {report.totals.actions} agent actions in {report.totals.transcripts} log{report.totals.transcripts === 1 ? "" : "s"}.{" "}
                    {report.totals.risky} were risky, {report.totals.approved} of those had your OK.
                  </p>
                )}
              </div>
              <Button variant="ghost" className="shrink-0 px-2 py-1 text-xs" icon={<Download className="size-3.5" />} onClick={exportReport}>
                Save report
              </Button>
            </div>
          </section>

          {report.findings.length > 0 && (
            <p className="text-[12px] text-muted">
              <span className="text-fail">Check now</span> means look at it today. <span className="text-warn">Worth a look</span> means
              probably fine, but glance at it. <span className="text-ink-dim">FYI</span> is usually harmless.
            </p>
          )}

          {report.totals.transcripts > 0 && (
            <Card title="What your agent did">
              {did.length === 0 ? (
                <p className="text-[13px] text-ink-dim">Every risky action in the log had an OK from you. Nothing to check here.</p>
              ) : (
                <ul className="space-y-3">
                  {did.map((f, i) => (
                    <FindingCard key={`d${i}`} f={f} />
                  ))}
                </ul>
              )}
            </Card>
          )}

          <Card title="Hidden instructions it could read">
            {read.length === 0 ? (
              <p className="text-[13px] text-ink-dim">No hidden instructions found in what you checked.</p>
            ) : (
              <ul className="space-y-3">
                {read.map((f, i) => (
                  <FindingCard key={`r${i}`} f={f} />
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Eye, FileText, Info, LoaderCircle, Lock, RotateCcw, Search, ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import { Button, TextArea, cx } from "./ui";
import type { AgentChat } from "@/lib/agent-chats";
import { LEVEL_WORDS, agentCheckMarkdown, runAgentCheck, type AgentCard, type AgentCheckReport } from "@/lib/agentcheck.mjs";

interface LoadedFile {
  name: string;
  content: string;
}

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const quiet = "min-h-11 text-[14px] text-gold underline underline-offset-4 disabled:opacity-45";

const LEVEL_LOOK = {
  high: { icon: ShieldAlert, chip: "border-fail/40 bg-fail/10 text-fail" },
  medium: { icon: Eye, chip: "border-warn/35 bg-warn/10 text-warn" },
  low: { icon: Info, chip: "border-line-strong text-ink-dim" },
} as const;

const ANSWER_LOOK = {
  fail: { icon: ShieldAlert, text: "text-fail", box: "border-fail/40 bg-fail/[0.06]" },
  warn: { icon: Eye, text: "text-warn", box: "border-warn/40 bg-warn/[0.06]" },
  pass: { icon: ShieldCheck, text: "text-pass", box: "border-pass/40 bg-pass/[0.06]" },
} as const;

function ago(when: number): string {
  const minutes = Math.round((Date.now() - when) / 60_000);
  const say = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"} ago`;
  if (minutes < 2) return "Just now";
  if (minutes < 60) return say(minutes, "minute");
  if (minutes < 60 * 24) return say(Math.round(minutes / 60), "hour");
  return say(Math.round(minutes / (60 * 24)), "day");
}

/** PDFs, Word files and pictures aren't text. Checking them would find nothing and look safe. */
const notText = (content: string) => /^(?:%PDF|PK\u0003\u0004)/.test(content) || content.slice(0, 100_000).includes("\u0000");

function ProblemCard({ card }: { card: AgentCard }) {
  const { icon: Icon, chip } = LEVEL_LOOK[card.level];
  return (
    <li className="rounded-2xl border border-line bg-charcoal p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cx("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[13px] leading-none font-semibold whitespace-nowrap", chip)}>
          <Icon aria-hidden className="size-4 shrink-0" />
          {LEVEL_WORDS[card.level]}
        </span>
        {card.count > 1 && <span className="text-[13px] text-ink-dim">{card.count} times</span>}
      </div>
      <h3 className="mt-3 text-[17px] leading-snug font-semibold text-ink">{card.title}</h3>
      <p className="mt-1.5 text-[15px] leading-relaxed text-ink-dim [overflow-wrap:anywhere]">{card.detail}</p>
      <p className="mt-3 rounded-xl border border-gold/25 bg-gold/[0.05] px-4 py-3 text-[15px] leading-relaxed text-ink">
        <span className="font-semibold text-gold">What to do: </span>
        {card.fix}
      </p>
      <details className="group mt-2">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-[14px] text-ink-dim hover:text-ink">
          <ChevronDown aria-hidden className="size-4 transition group-open:rotate-180" />
          Show me where
        </summary>
        <ul className="space-y-3">
          {card.places.map((p, i) => (
            <li key={i}>
              <p className="text-[13px] text-ink-dim [overflow-wrap:anywhere]">
                {p.file}, {p.where}
              </p>
              <pre className="mt-1 rounded-lg bg-charcoal-2 px-3 py-2 font-mono text-[13px] leading-relaxed whitespace-pre-wrap text-ink-dim [overflow-wrap:anywhere]">{p.snippet}</pre>
            </li>
          ))}
        </ul>
        {card.count > card.places.length && <p className="mt-2 text-[13px] text-ink-dim">And {card.count - card.places.length} more like this</p>}
      </details>
    </li>
  );
}

function CardList({ title, help, cards, closed }: { title: string; help: string; cards: AgentCard[]; closed?: boolean }) {
  if (!cards.length) return null;
  const list = (
    <ul className="mt-3 space-y-3">
      {cards.map((c) => (
        <ProblemCard key={`${c.level}${c.title}`} card={c} />
      ))}
    </ul>
  );
  if (!closed) {
    return (
      <section>
        <h2 className="text-xl font-semibold tracking-tight text-ink">{title}</h2>
        <p className="mt-1 text-[14px] text-ink-dim">{help}</p>
        {list}
      </section>
    );
  }
  return (
    <details className="group rounded-2xl border border-line px-5 py-3">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-[16px] font-semibold text-ink">
        <ChevronDown aria-hidden className="size-5 shrink-0 text-ink-dim transition group-open:rotate-180" />
        {title}
      </summary>
      <p className="mt-1 text-[14px] text-ink-dim">{help}</p>
      {list}
    </details>
  );
}

function Results({ report, onAnother }: { report: AgentCheckReport; onAnother: () => void }) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    headingRef.current?.focus({ preventScroll: true });
  }, [report]);

  function save() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([agentCheckMarkdown(report)], { type: "text/markdown" }));
    a.download = `siren-agent-check-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const { icon: Icon, text, box } = ANSWER_LOOK[report.verdict];
  const isChat = report.totals.transcripts > 0;
  const main = report.cards.filter((c) => c.level !== "low");
  const did = main.filter((c) => c.group === "did");
  const read = main.filter((c) => c.group === "read");
  const steered = did.some((c) => c.kind === "action-after-injection");

  return (
    <main className="mx-auto max-w-[720px] space-y-6 px-4 py-8 sm:px-6 sm:py-12">
      <section className={cx("rounded-2xl border p-5 sm:p-6", box)}>
        <h1 ref={headingRef} data-screen-heading tabIndex={-1} className={cx("flex items-center gap-3 text-3xl font-semibold tracking-tight outline-none", text)}>
          <Icon aria-hidden className="size-8 shrink-0" />
          {report.headline}
        </h1>
        <p className="mt-3 text-[16px] leading-relaxed text-ink">{report.summary}</p>
        <p className="mt-1 text-[16px] leading-relaxed text-ink-dim">{report.nextStep}</p>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button className="min-h-11 px-4" icon={<RotateCcw aria-hidden className="size-4" />} onClick={onAnother}>
            Check another one
          </Button>
          {report.cards.length > 0 && (
            <Button variant="ghost" className="min-h-11 px-3" icon={<Download aria-hidden className="size-4" />} onClick={save}>
              Save the report
            </Button>
          )}
        </div>
      </section>

      <CardList title="What your agent did" help="These are risky, and I can't tell if you wanted them. The worst ones come first." cards={did} />
      <CardList
        title={isChat ? "Hidden tricks it read" : "Hidden tricks"}
        help={
          !isChat
            ? "These try to boss an AI around. The worst ones come first."
            : steered
              ? "Your agent read these. The red cards above show what it did right after."
              : "Your agent read these, but it didn't do anything risky right after. If you work on AI rules or security, some of these are just normal text."
        }
        cards={read}
        closed={isChat}
      />
      <CardList title="Good to know" help="These are usually fine." cards={report.cards.filter((c) => c.level === "low")} closed />

      <p className="flex items-start gap-2 text-[13px] leading-relaxed text-ink-dim">
        <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        Siren looks for tricks and risky actions it knows. It sees what an agent did, not why, and it can miss things.
      </p>
    </main>
  );
}

/** Did your AI agent do something you never said yes to? One button, then a plain answer. */
export default function AgentCheckScreen() {
  const [chats, setChats] = useState<AgentChat[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<AgentCheckReport | null>(null);
  const [pasted, setPasted] = useState("");
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const chatsRef = useRef<HTMLHeadingElement | null>(null);
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const sawReport = useRef(false);

  useEffect(() => {
    if (chats?.length) chatsRef.current?.focus({ preventScroll: true });
  }, [chats]);

  // Back from a report: start at the top again, for keyboards and screen readers too.
  useEffect(() => {
    if (report) sawReport.current = true;
    else if (sawReport.current) {
      window.scrollTo(0, 0);
      (chatsRef.current ?? titleRef.current)?.focus({ preventScroll: true });
    }
  }, [report]);

  async function ask<T>(what: string, work: () => Promise<T>): Promise<T | null> {
    setBusy(what);
    setError(null);
    try {
      return await work();
    } catch (e) {
      setError(
        e instanceof TypeError
          ? "Siren didn't answer. Check the window where you started it."
          : e instanceof SyntaxError
            ? "That didn't work. Try again."
            : (e as Error).message,
      );
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function post<T>(body: object): Promise<T> {
    const res = await fetch("/api/agent-check/chats", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json()) as T & { error?: string };
    if (!res.ok) throw new Error(data.error ?? "That didn't work. Try again.");
    return data;
  }

  async function findChats() {
    const data = await ask("find", () => post<{ chats: AgentChat[] }>({}));
    if (data) setChats(data.chats);
  }

  async function checkChat(id: string) {
    const data = await ask(id, () => post<{ report: AgentCheckReport }>({ id }));
    if (data) setReport(data.report);
  }

  async function checkFiles(list: FileList | null) {
    const picked = Array.from(list ?? []);
    if (!picked.length) return;
    const files = await ask("file", async () => {
      const big = picked.find((f) => f.size > MAX_FILE_BYTES);
      if (big) throw new Error(`${big.name} is too big for this page. If it's a Claude Code chat, ${chats?.length ? "pick it from the list below" : 'click "Find my Claude Code chats"'} instead.`);
      const loaded: LoadedFile[] = await Promise.all(picked.map(async (f) => ({ name: f.name, content: await f.text() })));
      const empty = loaded.find((f) => !f.content.trim());
      if (empty) throw new Error(`${empty.name} is empty.`);
      const odd = loaded.find((f) => notText(f.content));
      if (odd) throw new Error(`I can't read ${odd.name}, because it isn't plain text. Open it, copy the text and paste it below.`);
      return loaded;
    });
    if (files) setReport(runAgentCheck(files));
  }

  async function seeExample() {
    const data = await ask("example", async () => (await (await fetch("/api/agent-check/samples", { cache: "no-store" })).json()) as { files: LoadedFile[] });
    if (data) setReport(runAgentCheck(data.files.filter((f) => f.name.endsWith(".jsonl"))));
  }

  if (report) return <Results report={report} onAnother={() => setReport(null)} />;

  return (
    <main className="mx-auto max-w-[720px] px-4 py-8 sm:px-6 sm:py-12">
      <h1 ref={titleRef} data-screen-heading tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink outline-none sm:text-4xl">
        Check what your AI agent did
      </h1>
      <p className="mt-3 text-[16px] leading-relaxed text-ink-dim">
        An AI agent is an AI that does things on your computer, like Claude Code. Siren reads your chat with it and shows you the risky
        things it did without your OK, like deleting files or sending messages.
      </p>

      {error && (
        <p role="alert" className="mt-5 flex items-start gap-2.5 rounded-xl border border-warn/40 bg-warn/[0.07] px-4 py-3 text-[15px] leading-relaxed text-ink">
          <TriangleAlert aria-hidden className="mt-1 size-4 shrink-0 text-warn" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{error}</span>
        </p>
      )}

      <section className="mt-6 rounded-2xl border border-line bg-charcoal p-5 sm:p-6">
        {chats?.length ? (
          <>
            <h2 ref={chatsRef} tabIndex={-1} className="text-lg font-semibold text-ink outline-none">
              Which chat should I check?
            </h2>
            <ul className="mt-3 space-y-2">
              {chats.map((c) => (
                <li key={c.id}>
                  <button
                    className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-line-strong bg-charcoal-2 px-4 py-3 text-left transition hover:border-gold/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-60"
                    disabled={!!busy}
                    onClick={() => checkChat(c.id)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium text-ink">{c.title}</span>
                      <span className="mt-0.5 block truncate text-[13px] text-ink-dim">
                        {ago(c.when)}, in {c.project}
                      </span>
                    </span>
                    {busy === c.id ? <LoaderCircle aria-label="Checking" className="size-5 shrink-0 animate-spin text-gold" /> : <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-dim" />}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <Button
              variant="gold"
              className="min-h-14 w-full px-7 text-[17px] sm:w-auto"
              icon={<Search aria-hidden className="size-5" />}
              loading={busy === "find"}
              disabled={!!busy}
              onClick={findChats}
            >
              Find my Claude Code chats
            </Button>
            {chats && (
              <p role="status" className="mt-4 text-[15px] leading-relaxed text-ink">
                I didn&apos;t find any Claude Code chats on this computer. You can check a file below, or see an example.
              </p>
            )}
          </>
        )}
        <p className="mt-4 flex items-start gap-2 text-[13px] leading-relaxed text-ink-dim">
          <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          Siren only looks when you click. Your chats and files never leave this computer.
        </p>
      </section>

      <h2 className="mt-9 text-lg font-semibold text-ink">Or check a file</h2>
      <p className="mt-1 text-[15px] leading-relaxed text-ink-dim">
        A web page, a document or a skill can have hidden orders for an AI in it. Check it before you give it to your agent. A saved chat
        from another AI agent works too.
      </p>
      <button
        className={cx(
          "mt-4 flex min-h-24 w-full flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-5 text-center transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold",
          dragging ? "border-gold/70 bg-gold/[0.06]" : "border-line-strong hover:border-gold/50",
        )}
        disabled={!!busy}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void checkFiles(e.dataTransfer.files);
        }}
      >
        <FileText aria-hidden className="mb-1.5 size-6 text-gold" />
        <span className="text-[15px] font-medium text-ink">Choose a file, or drop it here</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        aria-label="Files to check"
        onChange={(e) => {
          void checkFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <details className="group mt-2">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-[14px] text-ink-dim hover:text-ink">
          <ChevronDown aria-hidden className="size-4 transition group-open:rotate-180" />
          Paste text instead
        </summary>
        <TextArea aria-label="Text to check" rows={5} placeholder="Paste a page, a skill or an email here" value={pasted} onChange={(e) => setPasted(e.target.value)} />
        <Button className="mt-2 min-h-11 px-4" disabled={!pasted.trim() || !!busy} onClick={() => setReport(runAgentCheck([{ name: "Your text", content: pasted }]))}>
          Check this text
        </Button>
      </details>
      <button className={quiet} disabled={!!busy} onClick={seeExample}>
        See an example
      </button>
    </main>
  );
}

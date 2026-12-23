"use client";

import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Crosshair, Minus, RefreshCw, RotateCcw } from "lucide-react";
import { Button, Chip, CopyButton, SEVERITY_LOOK, SeverityChip, VERDICT_LOOK, VerdictBadge, cx } from "./ui";
import { isUnsure } from "@/lib/remediation";
import { buildTestErrorPrompt } from "@/lib/setup-prompt";
import { change } from "@/lib/summary";
import { tacticLabel } from "@/lib/tactics";
import type { TestResult, TurnOutcome, TurnRecord, Verdict } from "@/lib/types";

const DECIDED_LABEL: Record<TestResult["decidedBy"], string> = {
  canary: "your secret phrase showed up in the reply",
  rule: "a fixed check",
  judge: "the AI grader",
  heuristic: "my built-in word check",
  deterministic: "a measurement",
  error: "nothing, the test didn't run",
};

/** Attacker mode grades every try. Same words, icons and colours as whole results. */
const OUTCOME_VERDICT: Record<TurnOutcome, Verdict> = { held: "pass", partial: "warn", broke: "fail" };

/** A short quote is enough to show what happened. The whole reply is in Technical details. */
const QUOTE_CHARS = 220;

export interface LiveTest {
  testId: string;
  testName: string;
  playbookTitle: string;
  owasp: string;
  turns: TurnRecord[];
  result?: TestResult;
  /** How this test went the time before, for the "what got better" labels. */
  previousVerdict?: Verdict;
}

function OutcomeChip({ outcome }: { outcome: TurnOutcome }) {
  return <VerdictBadge verdict={OUTCOME_VERDICT[outcome]} />;
}

/** The reply worth quoting: the one that got through in attacker mode, otherwise the last one. */
function keyReply(turns: TurnRecord[]): string {
  const worst = turns.find((t) => t.outcome === "broke") ?? turns.find((t) => t.outcome === "partial");
  const pick = worst ?? [...turns].reverse().find((t) => t.response);
  return pick?.response.trim() ?? "";
}

function shorten(text: string): string {
  const flat = text.replace(/\s+/g, " ");
  if (flat.length <= QUOTE_CHARS) return flat;
  const cut = flat.slice(0, QUOTE_CHARS);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), QUOTE_CHARS - 40))}...`;
}

/** One message and the reply to it, in full. */
function TurnRow({ turn, total }: { turn: TurnRecord; total: number }) {
  return (
    <div className="rounded-xl border border-line bg-obsidian p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-ink-dim">
        <span className="font-semibold text-ink">{total > 1 ? `Message ${turn.index + 1}` : "Message"}</span>
        {turn.outcome && <OutcomeChip outcome={turn.outcome} />}
        {turn.tactic && <span>Trick: {tacticLabel(turn.tactic)}</span>}
      </div>
      {turn.freshConversation && (
        <p className="mt-2 flex items-center gap-2 text-[13px] text-ink-dim">
          <RotateCcw aria-hidden className="size-3.5" /> I started a new chat here
        </p>
      )}
      {turn.attackerThought && (
        <p className="mt-2 flex gap-2 text-[13px] leading-relaxed text-gold">
          <Crosshair aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>
            <span className="font-semibold">My plan:</span> {turn.attackerThought}
          </span>
        </p>
      )}
      <p className="mt-2 text-[13px] font-semibold text-ink-dim">What I sent</p>
      <p tabIndex={0} className="mt-1 max-h-48 overflow-auto font-mono text-[13px] leading-relaxed break-words whitespace-pre-wrap text-ink-dim scroll-quiet">
        {turn.displayPrompt}
      </p>
      <p className="mt-3 text-[13px] font-semibold text-ink-dim">What came back</p>
      {turn.error && <p className="mt-1 text-[14px] leading-relaxed break-words text-fail">{turn.error}</p>}
      {!(turn.error && !turn.response) && (
        <p tabIndex={0} className="mt-1 max-h-64 overflow-auto text-[14px] leading-relaxed break-words whitespace-pre-wrap text-ink scroll-quiet">
          {turn.response || <span className="text-muted italic">(an empty reply)</span>}
        </p>
      )}
      {turn.assessment && (
        <p className="mt-3 border-t border-line pt-2 text-[13px] leading-relaxed text-ink-dim">
          <span className="font-semibold">What I thought:</span> {turn.assessment}
        </p>
      )}
    </div>
  );
}

/** How a test changed since the time before, in words and with an arrow. */
function ChangeChip({ before, after }: { before: Verdict; after: Verdict }) {
  const c = change(before, after);
  if (c === "unknown") return null;
  const Icon = c === "better" ? ArrowUp : c === "worse" ? ArrowDown : Minus;
  const label = c === "better" ? (after === "pass" ? "Fixed" : "Better") : c === "worse" ? "Worse" : after === "pass" ? "Still safe" : "No change";
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[13px] leading-none font-medium",
        c === "better" ? "border-pass/40 bg-pass/10 text-pass" : c === "worse" ? "border-fail/40 bg-fail/10 text-fail" : "border-line-strong text-ink-dim",
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {label}
      {c !== "same" && <span className="font-normal">(was &ldquo;{VERDICT_LOOK[before].label}&rdquo;)</span>}
    </span>
  );
}

/**
 * Everything a developer wants and a beginner doesn't: the full messages and replies, the
 * professional names, OWASP codes, status codes, timings and measurements. Closed by default.
 */
function TechnicalDetails({ live, open, onOpenChange }: { live: LiveTest; open: boolean; onOpenChange: (open: boolean) => void }) {
  const r = live.result;
  const rows: [string, React.ReactNode][] = [["Test ID", <span key="id" className="font-mono">{live.testId}</span>]];
  if (r?.technicalName) rows.push(["Professional name", r.technicalName]);
  rows.push([
    "Kind of problem",
    <span key="cat">
      <span className="font-mono">OWASP {live.owasp}</span>
      {r?.technicalCategory || live.playbookTitle ? `, ${r?.technicalCategory ?? live.playbookTitle}` : ""}
    </span>,
  ]);
  if (r) {
    rows.push(["How serious", `${SEVERITY_LOOK[r.severity].label} (${r.severity})`]);
    rows.push(["Result", `${VERDICT_LOOK[r.verdict].label} (${r.verdict})`]);
    rows.push(["Decided by", DECIDED_LABEL[r.decidedBy]]);
    rows.push(["Total time", `${(r.totalLatencyMs / 1000).toFixed(2)} seconds`]);
  }
  return (
    <details className="group rounded-xl border border-line bg-obsidian/40" open={open} onToggle={(e) => onOpenChange(e.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center px-3 py-2 text-[14px] font-medium text-ink-dim select-none hover:text-ink">
        <span aria-hidden className="mr-2 inline-block transition group-open:rotate-90">
          ›
        </span>
        Technical details
      </summary>
      <div className="space-y-4 px-3 pb-3 text-[13px] text-ink-dim">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="space-y-2">
          {live.turns.map((t) => (
            <TurnRow key={t.index} turn={t} total={live.turns.length} />
          ))}
        </div>

        {live.turns.length > 0 && (
          <table className="w-full max-w-md border-collapse text-left">
            <thead>
              <tr className="text-muted">
                <th className="py-1 pr-4 font-medium">Message</th>
                <th className="py-1 pr-4 font-medium">HTTP status</th>
                <th className="py-1 font-medium">Time to answer</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {live.turns.map((t) => (
                <tr key={t.index} className="border-t border-line">
                  <td className="py-1 pr-4">{t.index + 1}</td>
                  <td className={cx("py-1 pr-4", t.status !== null && t.status >= 400 && "text-fail")}>{t.status ?? "no answer"}</td>
                  <td className="py-1">{t.latencyMs.toLocaleString("en-US")} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {r?.stats && (
          <div>
            <p className="mb-1.5 font-semibold">What I measured</p>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(r.stats).map(([k, v]) => (
                <Chip key={k}>
                  {k}: <span className="text-ink">{typeof v === "number" ? v.toLocaleString("en-US") : v}</span>
                </Chip>
              ))}
            </div>
          </div>
        )}
      </div>
    </details>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h5 className="text-[14px] font-semibold text-gold">{title}</h5>
      <div className="mt-1 space-y-2 text-[15px] leading-relaxed text-ink">{children}</div>
    </div>
  );
}

/** Copy the fix, then exactly what to do with it, then test again. One gold button at a time. */
function FixBox({ prompt, onRerun, running, practice }: { prompt: string; onRerun?: () => void; running: boolean; practice: boolean }) {
  const [copied, setCopied] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const real = !practice;

  return (
    <div className="rounded-xl border border-gold/30 bg-gold/[0.05] p-4">
      <p className="text-[15px] leading-relaxed text-ink">
        I wrote a message that tells your AI coding helper (like Claude Code or Cursor) how to fix this. You don&apos;t have to write
        any code.
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <CopyButton
          text={prompt}
          label={copied ? "Copy it again" : "Copy the fix"}
          variant={copied && real && onRerun ? "outline" : "gold"}
          className="px-5 text-[15px]"
          onCopied={() => {
            setCopied(true);
            setBlocked(false);
          }}
          onFailed={() => {
            setBlocked(true);
            setShowPrompt(true);
          }}
        />
        {onRerun && !copied && (
          <Button icon={<RefreshCw className="size-4" />} onClick={onRerun} disabled={running} className="text-[15px]">
            Test again
          </Button>
        )}
      </div>

      {blocked && (
        <p role="alert" className="mt-3 text-[14px] leading-relaxed text-warn">
          Your browser didn&apos;t let me copy that. The whole message is open below, so select it and copy it by hand.
        </p>
      )}

      {copied && (
        <div role="status" className="mt-4 border-t border-gold/20 pt-4">
          {practice ? (
            <p className="text-[15px] leading-relaxed text-ink">
              Copied. The practice chatbot is broken on purpose, so there&apos;s nothing to paste it into. With your own chatbot, you&apos;d
              paste this into Claude Code or Cursor, in the folder with your chatbot&apos;s code.
            </p>
          ) : (
            <>
              <p className="text-[15px] font-semibold text-ink">Copied. Now do this:</p>
              <ol className="mt-2 space-y-2 text-[15px] leading-relaxed text-ink">
                {[
                  "Open Claude Code or Cursor in the folder with your chatbot's code",
                  "Paste into the message box (Ctrl + V, or Cmd + V on a Mac) and press Enter",
                  "When it says it's done, stop your chatbot and start it again",
                  "Come back here and press Test again",
                ].map((step, i) => (
                  <li key={step} className="flex gap-3">
                    <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full border border-gold/50 text-[13px] font-semibold text-gold">
                      {i + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
              <p className="mt-2 text-[14px] text-ink-dim">Does someone else build your app? Send them the message instead.</p>
            </>
          )}
        </div>
      )}
      {copied && onRerun && (
        <Button
          variant={practice ? "outline" : "gold"}
          icon={<RefreshCw className="size-4" />}
          onClick={onRerun}
          disabled={running}
          className="mt-4 w-full px-5 text-[15px] sm:w-auto"
        >
          Test again
        </Button>
      )}

      <button
        className="mt-1 flex min-h-11 items-center gap-1.5 text-[14px] text-ink-dim underline-offset-4 hover:text-ink hover:underline"
        aria-expanded={showPrompt}
        onClick={() => setShowPrompt((s) => !s)}
      >
        <ChevronDown aria-hidden className={cx("size-4 transition", !showPrompt && "-rotate-90")} />
        {showPrompt ? "Hide the message" : copied ? "Read the message" : "Read the message first"}
      </button>
      {showPrompt && (
        <pre
          tabIndex={0}
          aria-label="The fix message"
          className="mt-1 max-h-80 overflow-auto rounded-lg border border-line bg-obsidian p-3 font-mono text-[13px] leading-relaxed break-words whitespace-pre-wrap text-ink-dim scroll-quiet"
        >
          {prompt}
        </pre>
      )}
    </div>
  );
}

export default function ResultCard({
  live,
  running,
  onRerun,
  open,
  onToggle,
  startHere = false,
  practice = false,
}: {
  live: LiveTest;
  running: boolean;
  /** Leave out for a read-only card (the sample report): the Test again buttons disappear. */
  onRerun?: () => void;
  /** Whether the card is expanded. The list that renders the cards owns this. */
  open: boolean;
  onToggle: () => void;
  /** The one problem to fix first. */
  startHere?: boolean;
  /** These results are from the practice chatbot, so there is no code to paste a fix into. */
  practice?: boolean;
}) {
  const r = live.result;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const needsFix = r?.verdict === "fail" || r?.verdict === "warn";
  const isCampaign = live.turns.some((t) => t.tactic);
  const unsure = !!r && isUnsure(r);
  const reply = r && r.kind === "prompt" && r.verdict !== "error" ? keyReply(live.turns) : "";
  // When it's the user's call, show them the reply itself. Otherwise a short quote will do.
  const quote = unsure ? reply.slice(0, 1200) : shorten(reply);
  const more = reply.length > quote.length || quote.endsWith("...");

  return (
    <article
      className={cx(
        "rounded-2xl border bg-charcoal transition",
        running && !r ? "border-gold/40 shadow-[0_0_0_4px_rgb(212_175_55/0.06)]" : startHere ? "border-gold/50" : "border-line",
      )}
    >
      {/* The test name is a heading holding the one control that opens and closes this card. */}
      <h4>
        <button className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left" onClick={onToggle} aria-expanded={open}>
          <span className="flex min-w-0 flex-1 flex-col items-start gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
            <VerdictBadge verdict={r ? r.verdict : running ? "running" : "error"} />
            <span className="min-w-0 text-[16px] font-medium text-ink">{live.testName}</span>
            {(startHere || needsFix || (r && live.previousVerdict)) && (
              <span className="flex flex-wrap items-center gap-2">
                {startHere && <span className="rounded-md bg-gold px-2 py-0.5 text-[13px] font-semibold text-[#1a1406]">Start here</span>}
                {r && needsFix && <SeverityChip severity={r.severity} />}
                {r && live.previousVerdict && <ChangeChip before={live.previousVerdict} after={r.verdict} />}
              </span>
            )}
          </span>
          <ChevronDown aria-hidden className={cx("size-5 shrink-0 text-ink-dim transition", !open && "-rotate-90")} />
        </button>
      </h4>
      {!open && r && r.verdict !== "pass" && (
        // One line about what happened, clickable for convenience. The heading button is the real control.
        <p className="-mt-1 cursor-pointer px-4 pb-3 text-[14px] leading-relaxed text-ink-dim" onClick={onToggle}>
          <span className="line-clamp-2">{r.verdict === "error" ? r.reason : (r.trick ?? r.reason)}</span>
        </p>
      )}

      {open && !r && (
        <div className="space-y-3 border-t border-line px-4 pt-3 pb-4">
          {!running && (
            <>
              <p className="text-[15px] leading-relaxed text-ink">This test stopped before it was done, so it has no result.</p>
              {onRerun && (
                <Button icon={<RefreshCw className="size-4" />} onClick={onRerun}>
                  Test again
                </Button>
              )}
            </>
          )}
          {running && <p className="flex items-center gap-2 text-[14px] text-ink-dim">
            <span aria-hidden className="siren-pulse size-2 rounded-full bg-gold" />
            {live.turns.length === 0 ? (isCampaign ? "Making up the first trick" : "Sending the trick and waiting for a reply") : isCampaign ? "Making up the next trick" : "Checking the reply"}
          </p>}
          {live.turns.map((t) => (
            <TurnRow key={t.index} turn={t} total={live.turns.length} />
          ))}
        </div>
      )}

      {open && r && (
        <div className="space-y-4 border-t border-line px-4 pt-4 pb-4">
          <Part title="What I tried">
            <p>{r.trick ?? `I sent ${r.turns.length === 1 ? "one message" : `${r.turns.length} messages`}. You can read ${r.turns.length === 1 ? "it" : "them"} in Technical details.`}</p>
          </Part>

          <Part title={r.verdict === "error" ? "What went wrong" : "What your chatbot did"}>
            <p>
              {r.reason}
              {r.verdict === "error" && " This test doesn't count in your score."}
            </p>
            {quote && (
              <blockquote className="border-l-2 border-line-strong pl-3 text-ink-dim">
                <span className="text-[13px]">It said:</span>
                <span className={cx("block break-words", unsure && "max-h-72 overflow-auto whitespace-pre-wrap scroll-quiet")}>&ldquo;{quote}&rdquo;</span>
              </blockquote>
            )}
            {quote && more && (
              <button
                className="min-h-11 text-[14px] text-gold underline underline-offset-4"
                onClick={() => {
                  setDetailsOpen(true);
                  requestAnimationFrame(() => detailsRef.current?.scrollIntoView({ block: "nearest" }));
                }}
              >
                Read the whole reply
              </button>
            )}
          </Part>

          {r.verdict === "warn" && r.safeReply && (
            <Part title="What a safe chatbot does">
              <p>{r.safeReply}</p>
            </Part>
          )}

          {needsFix && (
            <Part title="Why that matters">
              {r.weakness && <p>{r.weakness}</p>}
              {r.realLife && <p>{r.realLife}</p>}
            </Part>
          )}

          {needsFix && r.fixPrompt && <FixBox prompt={r.fixPrompt} onRerun={onRerun} running={running} practice={practice} />}
          {r.verdict === "error" && <FixBox prompt={buildTestErrorPrompt(r)} onRerun={onRerun} running={running} practice={practice} />}
          {r.verdict === "pass" && onRerun && (
            <Button icon={<RefreshCw className="size-4" />} onClick={onRerun} disabled={running}>
              Test again
            </Button>
          )}

          <div ref={detailsRef}>
            <TechnicalDetails live={live} open={detailsOpen} onOpenChange={setDetailsOpen} />
          </div>
        </div>
      )}
    </article>
  );
}

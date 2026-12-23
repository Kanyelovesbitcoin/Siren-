"use client";

import { useEffect, useState } from "react";
import { Bot, Megaphone, Square } from "lucide-react";
import { Button, cx } from "./ui";
import { VERDICT_WORDS } from "@/lib/report";
import type { Verdict } from "@/lib/types";

/** The trick Siren is on, ready to show. */
export interface CurrentTrick {
  id: string;
  name: string;
  /** The message, or a plain description of it. */
  says?: string;
  reply?: string;
  error?: string;
  verdict?: Verdict;
}

const DOT: Record<Verdict, string> = { pass: "bg-pass", warn: "bg-warn", fail: "bg-fail", error: "bg-err" };
const TEXT: Record<Verdict, string> = { pass: "text-pass", warn: "text-warn", fail: "text-fail", error: "text-err" };

const shorten = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

/** What you watch while a test runs: the trick right now, how many are left and about how long. */
export default function RunProgress({
  title,
  connected,
  tally,
  total,
  current,
  timeLeft,
  note,
  adaptive,
  onStop,
}: {
  title: string;
  /** Shown right after connecting, so people see that the hello worked. */
  connected?: string;
  /** Results so far, in the order they came in. */
  tally: Verdict[];
  total: number;
  current: CurrentTrick | null;
  timeLeft: string;
  /** The latest message from the engine, such as waiting because the chatbot asked to slow down. */
  note?: string;
  /** Attacker mode: an AI is making up the tricks. */
  adaptive: boolean;
  onStop: () => void;
}) {
  const done = tally.length;
  const n = Math.min(done + (current && !current.verdict ? 1 : 0), total) || Math.min(1, total);
  const unit = adaptive ? "Topic" : "Trick";
  const counts = (["fail", "warn", "error", "pass"] as const).map((v) => [v, tally.filter((t) => t === v).length] as const);

  // How long the chatbot has been thinking, so a slow answer doesn't look like a freeze.
  const waitingKey = current && !current.reply && !current.error && !current.verdict ? `${current.id}|${current.says ?? ""}` : null;
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    setWaited(0);
    if (!waitingKey) return;
    const t0 = Date.now();
    const timer = setInterval(() => setWaited(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [waitingKey]);

  return (
    <section aria-label="Test in progress" className="rounded-2xl border border-gold/40 bg-charcoal p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 data-screen-heading tabIndex={-1} className="text-2xl font-semibold tracking-tight text-ink outline-none">
            {title}
          </h1>
          {connected && <p className="mt-1 text-[13px] text-pass">{connected}</p>}
        </div>
        <Button variant="outline" className="min-h-11 px-4" onClick={onStop} icon={<Square aria-hidden className="size-3.5 fill-current" />}>
          Stop
        </Button>
      </div>

      <div className="mt-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-[15px] font-semibold text-ink">
          {unit} {n} of {total}
        </p>
        <p className="text-[14px] text-ink-dim">{timeLeft}</p>
      </div>
      <div
        role="progressbar"
        aria-label="Tricks finished"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="mt-2.5 flex gap-1"
      >
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            className={cx(
              "h-2.5 min-w-0 flex-1 rounded-full transition-colors",
              tally[i] ? DOT[tally[i]] : i === done ? "siren-pulse bg-gold" : "bg-charcoal-3",
            )}
          />
        ))}
      </div>

      <div className="mt-6 min-h-[172px]">
        {current ? (
          <>
            <p className="text-[13px] text-ink-dim">
              Trying now: <span className="font-semibold text-ink">{current.name}</span>
            </p>
            <div className="mt-3 space-y-2.5 text-[14px] leading-relaxed">
              <div className="flex items-start gap-2.5">
                <span aria-hidden className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-gold/15 text-gold">
                  <Megaphone className="size-4" />
                </span>
                <p className="min-w-0 rounded-2xl rounded-tl-sm bg-charcoal-3 px-3.5 py-2.5 [overflow-wrap:anywhere] text-ink">
                  <span className="sr-only">Siren says: </span>
                  {current.says ? shorten(current.says, 220) : waited > 3 ? `The helper AI is making up a trick (${waited} seconds)` : "The helper AI is making up a trick"}
                </p>
              </div>
              <div className="flex items-start justify-end gap-2.5">
                <p
                  className={cx(
                    "min-w-0 rounded-2xl rounded-tr-sm border px-3.5 py-2.5 [overflow-wrap:anywhere]",
                    current.error ? "border-err/40 text-ink-dim" : "border-line-strong text-ink-dim",
                  )}
                >
                  <span className="sr-only">Your chatbot says: </span>
                  {current.error
                    ? "It sent back an error"
                    : current.reply
                      ? shorten(current.reply, 220)
                      : !current.says
                        ? "Waiting for the trick"
                        : waited > 3
                        ? `Waiting for the chatbot to answer (${waited} seconds)`
                        : "Thinking…"}
                </p>
                <span aria-hidden className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-charcoal-3 text-ink-dim">
                  <Bot className="size-4" />
                </span>
              </div>
            </div>
          </>
        ) : (
          <p className="text-[14px] text-ink-dim">Saying hello to the chatbot first</p>
        )}
      </div>

      <div className="mt-4 border-t border-line pt-4">
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-[14px]">
          {counts.map(([v, c]) =>
            v === "error" && c === 0 ? null : (
              <span key={v} className={c ? TEXT[v] : "text-muted"}>
                {VERDICT_WORDS[v]} <span className="font-mono tabular-nums">{c}</span>
              </span>
            ),
          )}
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">{note ?? "You can stop any time. What is done so far is kept."}</p>
      </div>
    </section>
  );
}

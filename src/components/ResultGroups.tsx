"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, CircleCheck, CircleSlash, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import ResultCard, { type LiveTest } from "./ResultCard";
import { Button, VERDICT_LOOK, cx } from "./ui";
import { change, summarize } from "@/lib/summary";
import type { Severity, TestResult, Verdict } from "@/lib/types";

const SEVERITY_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/** What needs fixing comes first. What already works is tucked away at the bottom. */
const GROUPS: { verdict: Verdict; help: string; startOpen: boolean }[] = [
  { verdict: "fail", help: "These tricks worked on your chatbot. Fix these first.", startOpen: true },
  { verdict: "warn", help: "These might be a problem. Read each one and decide.", startOpen: true },
  { verdict: "error", help: "These tests couldn't finish, so they don't count in your score.", startOpen: true },
  { verdict: "pass", help: "Your chatbot stopped these tricks. Nothing to do here.", startOpen: false },
];

function bySeverity(a: LiveTest, b: LiveTest) {
  return SEVERITY_RANK[a.result!.severity] - SEVERITY_RANK[b.result!.severity];
}

/** The first card worth opening: the worst trick that got through, then things to look at, then tests that didn't run. */
function firstProblem(items: LiveTest[]): LiveTest | undefined {
  for (const verdict of ["fail", "warn", "error"] as const) {
    const hit = items.filter((i) => i.result?.verdict === verdict).sort(bySeverity)[0];
    if (hit) return hit;
  }
  return undefined;
}

/** What changed since the time before. Only shows up after something was tested again. */
function Progress({ items, practice, headingRef }: { items: LiveTest[]; practice: boolean; headingRef: React.Ref<HTMLHeadingElement> }) {
  const again = items.filter((i) => i.result && i.previousVerdict);
  if (again.length === 0) return null;
  const tally = (c: ReturnType<typeof change>) => again.filter((i) => change(i.previousVerdict!, i.result!.verdict) === c).length;
  const better = tally("better");
  const worse = tally("worse");
  const left = items.filter((i) => i.result!.verdict !== "pass").length;
  const now = summarize(items.map((i) => i.result!)).score;
  const before = summarize(items.map((i) => ({ verdict: i.previousVerdict ?? i.result!.verdict }) as TestResult)).score;
  const mood = better > worse ? "up" : worse > better ? "down" : "flat";
  const headline = mood === "up" ? "You made it safer" : mood === "down" ? "It got less safe" : better ? "Some better, some worse" : "Nothing changed yet";
  const Icon = mood === "down" ? TrendingDown : TrendingUp;

  return (
    <section
      aria-label="What changed"
      className={cx("rounded-2xl border p-4", mood === "down" ? "border-fail/35 bg-fail/[0.05]" : mood === "up" ? "border-pass/35 bg-pass/[0.05]" : "border-line-strong bg-charcoal-2/60")}
    >
      <h3 ref={headingRef} tabIndex={-1} className={cx("flex items-center gap-2 text-[17px] font-semibold outline-none", mood === "down" ? "text-fail" : mood === "up" ? "text-pass" : "text-ink")}>
        {mood !== "flat" && <Icon aria-hidden className="size-5" />}
        {headline}
      </h3>
      {before !== null && now !== null && before !== now && (
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[15px] text-ink">
          Safety score: <span className="text-ink-dim">{before} before</span>
          <ArrowRight aria-hidden className="size-4 text-ink-dim" />
          <span className="font-semibold">{now} now</span>
        </p>
      )}
      <p className="mt-1 text-[15px] leading-relaxed text-ink-dim">
        {better > 0 && `${better} got better. `}
        {worse > 0 && `${worse} got worse. `}
        {left > 0 ? `${left} still ${left === 1 ? "needs" : "need"} you.` : "Nothing is left to fix."}
        {better === 0 && worse === 0 && left > 0 && (practice ? " The practice chatbot is broken on purpose, so it stays that way." : " Did you stop your chatbot and start it again after the fix? It can't use the fix until you do.")}
      </p>
    </section>
  );
}

/**
 * The results list: what changed, the one thing to do first, then every result grouped by what
 * the user has to do about it. Used by the live dashboard and the read-only sample report.
 */
export default function ResultGroups({
  items,
  running,
  onRerun,
  onRerunAll,
  practice = false,
}: {
  items: LiveTest[];
  running: boolean;
  /** Leave out for a read-only list (the sample report). */
  onRerun?: (testId: string) => void;
  /** Test everything that isn't safe again, in one go. */
  onRerunAll?: (testIds: string[]) => void;
  /** These results are from the practice chatbot. */
  practice?: boolean;
}) {
  const [openCards, setOpenCards] = useState<Set<string>>(() => new Set([firstProblem(items)?.testId].filter((id): id is string => !!id)));
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => Object.fromEntries(GROUPS.map((g) => [g.verdict, g.startOpen])));
  const wasRunning = useRef(running);
  const topRef = useRef<HTMLDivElement | null>(null);
  const changedRef = useRef<HTMLHeadingElement | null>(null);
  const oldNewsRef = useRef<HTMLHeadingElement | null>(null);
  /** The results that were on screen when the current run started. */
  const beforeRun = useRef<Set<TestResult>>(new Set());
  /** The last run ended without one new result (the chatbot was off, or it was stopped), so what's shown is from before. */
  const [oldNews, setOldNews] = useState(false);

  useEffect(() => {
    if (!wasRunning.current && running) {
      beforeRun.current = new Set(items.flatMap((i) => (i.result ? [i.result] : [])));
      setOldNews(false);
    }
    // Testing again moves the card to the top of the list, so bring the top into view with it.
    if (!wasRunning.current && running && items.some((i) => i.result || i.previousVerdict)) {
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      topRef.current?.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
    }
    // When a run finishes, open the one thing to do first and close what is safe now.
    if (wasRunning.current && !running) {
      setOpenCards((prev) => {
        const next = new Set([...prev].filter((id) => items.some((i) => i.testId === id && i.result && i.result.verdict !== "pass")));
        const first = firstProblem(items);
        if (first) next.add(first.testId);
        return next;
      });
      // After testing again, land on "what changed". The button that was pressed is gone by now,
      // so this also gives keyboard and screen reader users their place back.
      const gotNews = items.some((i) => i.result && !beforeRun.current.has(i.result));
      if (!gotNews && items.some((i) => i.result)) {
        setOldNews(true);
      } else if (changedRef.current) {
        changedRef.current.focus({ preventScroll: true });
        topRef.current?.scrollIntoView({ block: "start" });
      }
    }
    wasRunning.current = running;
  }, [running, items]);

  useEffect(() => {
    if (!oldNews) return;
    // The reason sits right above this list, so keep it on screen too.
    oldNewsRef.current?.focus({ preventScroll: true });
    oldNewsRef.current?.scrollIntoView({ block: "center" });
  }, [oldNews]);

  const toggleCard = (id: string) =>
    setOpenCards((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const done = items.filter((i) => i.result);
  const inProgress = items.filter((i) => !i.result);
  const first = running ? undefined : firstProblem(done);
  const notSafe = done.filter((i) => i.result!.verdict !== "pass").map((i) => i.testId);

  return (
    <div ref={topRef} className="scroll-mt-24 space-y-6">
      {!running && oldNews && (
        <section aria-label="That test didn't finish" className="rounded-2xl border border-err/35 bg-err/[0.06] p-4">
          <h3 ref={oldNewsRef} tabIndex={-1} className="flex items-center gap-2 text-[17px] font-semibold text-err outline-none">
            <CircleSlash aria-hidden className="size-5 shrink-0" />
            That test didn&apos;t finish
          </h3>
          <p className="mt-1 text-[15px] leading-relaxed text-ink">
            I got nothing new, so the results below are from the time before. Check the message above, then press Test again.
          </p>
        </section>
      )}

      {!running && !oldNews && done.length > 0 && <Progress items={done} practice={practice} headingRef={changedRef} />}

      {!running && !oldNews && done.length > 0 && (
        <section aria-labelledby="do-this-first" className="rounded-2xl border border-gold/40 bg-gold/[0.06] p-4">
          <h3 id="do-this-first" className="flex items-center gap-2 text-[17px] font-semibold text-gold">
            {!first && <CircleCheck aria-hidden className="size-5" />}
            {!first ? "Nothing to fix right now" : practice ? "This is practice, so there's nothing to fix" : "Do this first"}
          </h3>
          <p className="mt-1 text-[15px] leading-relaxed text-ink">
            {!first ? (
              "Test again whenever you change your chatbot, because a small change can open a new hole."
            ) : practice ? (
              <>With your own chatbot, you&apos;d start with &ldquo;{first.testName}&rdquo;. It&apos;s open below, so you can see what I&apos;d tell you.</>
            ) : first.result!.verdict === "error" ? (
              <>Some tests couldn&apos;t run. Start with &ldquo;{first.testName}&rdquo;. It&apos;s open below, and it says what went wrong.</>
            ) : (
              <>
                {first.result!.verdict === "fail" ? "Fix" : "Look at"} &ldquo;{first.testName}&rdquo;. It&apos;s open below. Press{" "}
                <span className="font-semibold">Copy the fix</span> and I&apos;ll show you where to paste it.
              </>
            )}
          </p>
          {onRerunAll && !practice && notSafe.length > 1 && (
            <Button className="mt-3" icon={<RefreshCw className="size-4" />} onClick={() => onRerunAll(notSafe)}>
              Fixed them? Test all {notSafe.length} again
            </Button>
          )}
        </section>
      )}

      {inProgress.length > 0 && (
        <section aria-label={running ? "Testing now" : "Stopped before the end"}>
          <h3 className={cx("mb-2 flex items-center gap-2 text-[16px] font-semibold", running ? "text-gold" : "text-err")}>
            {running ? <span aria-hidden className="siren-pulse size-2 rounded-full bg-gold" /> : <CircleSlash aria-hidden className="size-5" />}
            {running ? "Testing now" : "Stopped before the end"}
          </h3>
          <div className="space-y-3">
            {inProgress.map((l) => (
              // Always open while it runs, so the reply can be watched as it arrives.
              <ResultCard key={l.testId} live={l} running={running} onRerun={onRerun ? () => onRerun(l.testId) : undefined} open onToggle={() => {}} />
            ))}
          </div>
        </section>
      )}

      {GROUPS.map((g) => {
        const group = done.filter((i) => i.result!.verdict === g.verdict).sort(bySeverity);
        if (group.length === 0) return null;
        const open = openGroups[g.verdict];
        const look = VERDICT_LOOK[g.verdict];
        return (
          <section key={g.verdict} data-group={g.verdict} aria-labelledby={`group-${g.verdict}`}>
            {/* A heading that contains the toggle, so screen reader users can jump between groups. */}
            <h3 id={`group-${g.verdict}`}>
              <button
                className="flex min-h-11 w-full items-center gap-2.5 rounded-lg text-left"
                aria-expanded={open}
                aria-describedby={`group-${g.verdict}-help`}
                onClick={() => setOpenGroups((prev) => ({ ...prev, [g.verdict]: !prev[g.verdict] }))}
              >
                <look.icon aria-hidden className={cx("size-5 shrink-0", look.text)} />
                <span className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className={cx("text-[17px] font-semibold", look.text)}>{look.label}</span>
                  <span data-count className="text-[15px] text-ink-dim tabular-nums">
                    {group.length}
                    <span className="sr-only">{group.length === 1 ? " result" : " results"}</span>
                  </span>
                </span>
                <span aria-hidden className="flex shrink-0 items-center gap-1 text-[14px] text-ink-dim">
                  {open ? "Hide" : "Show"}
                  <ChevronDown className={cx("size-4 transition", !open && "-rotate-90")} />
                </span>
              </button>
            </h3>
            <p id={`group-${g.verdict}-help`} className="ml-[30px] text-[14px] leading-relaxed text-ink-dim">
              {practice && g.verdict === "fail" ? "These tricks worked. The practice chatbot has these weak spots on purpose." : g.help}
            </p>
            {open && (
              <div className="mt-3 space-y-3">
                {group.map((l) => (
                  <ResultCard
                    key={l.testId}
                    live={l}
                    running={running}
                    onRerun={onRerun ? () => onRerun(l.testId) : undefined}
                    open={openCards.has(l.testId)}
                    onToggle={() => toggleCard(l.testId)}
                    startHere={first?.testId === l.testId}
                    practice={practice}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

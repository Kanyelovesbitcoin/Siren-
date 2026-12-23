"use client";

import { ArrowLeft, Monitor } from "lucide-react";
import { type LiveTest } from "./ResultCard";
import ResultGroups from "./ResultGroups";
import ScoreTiles from "./ScoreTiles";
import { Button, CopyButton } from "./ui";
import sample from "@/data/sample-report.json";
import { summarize } from "@/lib/summary";
import type { TestResult } from "@/lib/types";

const RESULTS = sample.results as TestResult[];
const CARDS: LiveTest[] = RESULTS.map((r) => ({
  testId: r.testId,
  testName: r.testName,
  playbookTitle: r.playbookTitle,
  owasp: r.owasp,
  turns: r.turns,
  result: r,
}));
const SUMMARY = summarize(RESULTS);

/**
 * A read-only sample report. It is built from a saved, real test of the practice chatbot and
 * makes no network requests, so it works on a phone, where Siren can't reach an app to test.
 */
export default function SampleReport({
  onPhone,
  onLeave,
}: {
  /** True when shown because the screen is phone-sized. */
  onPhone: boolean;
  /** Leave the sample and go to the full app. */
  onLeave: () => void;
}) {
  const pageUrl = typeof window === "undefined" ? "" : window.location.origin + window.location.pathname;

  return (
    <main className="mx-auto max-w-2xl space-y-5 px-4 py-5 sm:px-6 sm:py-8">
      <div>
        <h1 data-screen-heading tabIndex={-1} className="text-[26px] leading-tight font-semibold tracking-tight text-ink outline-none sm:text-3xl">
          Can these tricks fool <span className="gold-text">a practice chatbot?</span>
        </h1>
        <p className="mt-2 text-[15px] leading-relaxed text-ink-dim">
          This is a sample. I sent {RESULTS.length} tricks to a practice chatbot that was built with holes on purpose. Pretend it&apos;s
          yours and see what I found.
        </p>
        <button className="mt-1 inline-flex min-h-11 items-center gap-2 text-left text-[14px] text-gold underline underline-offset-4" onClick={onLeave}>
          {onPhone ? (
            "On a computer? Test your own chatbot"
          ) : (
            <>
              <ArrowLeft aria-hidden className="size-4 shrink-0" /> Back to the start screen
            </>
          )}
        </button>
      </div>

      <ScoreTiles {...SUMMARY} practice />

      {/* Same grouped list as the live dashboard. The first problem starts open. Read-only, so no Test again. */}
      <h2 className="sr-only">What I found</h2>
      <ResultGroups items={CARDS} running={false} practice />

      <div className="rounded-2xl border border-line bg-charcoal p-5 text-center">
        <Monitor aria-hidden className="mx-auto size-7 text-gold" />
        <h2 className="mt-2 text-lg font-semibold text-ink">Want to test your own chatbot?</h2>
        <p className="mx-auto mt-1 max-w-md text-[15px] leading-relaxed text-ink-dim">
          {onPhone
            ? "You need a computer for that, because I test chatbots that run on the same computer as me. Send yourself this link and open it there."
            : "Go back to the start screen. You can try the practice chatbot yourself, or connect your own."}
        </p>
        <div className="mt-4 flex flex-col items-center gap-1">
          {onPhone && pageUrl ? (
            <>
              <CopyButton text={pageUrl} label="Copy the link" variant="gold" className="w-full px-5 text-[15px] sm:w-auto" />
              {/* Zooming in on a computer also makes the screen "small". Give those users a way out. */}
              <button className="min-h-11 text-[14px] text-gold underline underline-offset-4" onClick={onLeave}>
                I&apos;m already on a computer
              </button>
            </>
          ) : (
            <Button variant="gold" className="px-5 text-[15px]" onClick={onLeave}>
              Go to the start screen
            </Button>
          )}
        </div>
      </div>
    </main>
  );
}

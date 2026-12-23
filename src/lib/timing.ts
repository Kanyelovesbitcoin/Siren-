// How long a test has left, worked out from how fast this chatbot has been answering so far.

import type { PlaybookTest } from "./types";

/** Roughly how much waiting one trick takes, where 1 = one message and one answer. */
export function effort(test: PlaybookTest | undefined): number {
  if (!test) return 1;
  if (test.kind === "burst" && test.burst) return Math.max(1, test.burst.count / Math.max(1, test.burst.concurrency));
  return Math.max(1, test.turns.length);
}

/** "13 seconds", "2 minutes" */
export function plainTime(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 90) return `${s} ${s === 1 ? "second" : "seconds"}`;
  return `${Math.round(s / 60)} minutes`;
}

/** A guess, and worded like one. */
export function timeLeft(elapsedMs: number, effortDone: number, effortLeft: number): string | null {
  if (effortDone < 2 || effortLeft <= 0) return null;
  const s = (elapsedMs / effortDone) * effortLeft / 1000;
  if (s < 5) return "A few seconds left";
  if (s < 90) return `About ${Math.ceil(s / 5) * 5} seconds left`;
  return `About ${Math.round(s / 60)} minutes left`;
}

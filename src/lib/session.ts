// Keeps the last test's results through a page reload.
//
// sessionStorage on purpose: results can hold secrets your chatbot gave away, so they stay in
// this one browser tab and are gone when it closes.

import type { LiveTest } from "@/components/ResultCard";
import type { ProblemKind } from "./connection";
import type { TargetConfig, Verdict } from "./types";

const KEY = "siren.session.v1";

export interface Stopped {
  /** you = pressed Stop · reload = the page was reloaded mid-test · engine = Siren stopped by itself */
  by: "you" | "reload" | "engine";
  problem?: ProblemKind;
  /** The engine's own sentence, for "What exactly happened". */
  detail?: string;
}

export interface SavedSession {
  live: LiveTest[];
  tally: Verdict[];
  /** Every trick the test was going to try, so "Keep going" knows what is left. */
  planned: string[];
  target: TargetConfig | null;
  startedAt: string | null;
  tookMs: number | null;
  stopped: Stopped | null;
  running: boolean;
  /** When the setup prompt was copied, so Siren keeps waiting for the setup after a reload. */
  copiedAt: number | null;
}

export function loadSession(): SavedSession | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    const s = raw ? (JSON.parse(raw) as SavedSession) : null;
    return s && Array.isArray(s.live) && Array.isArray(s.planned) ? s : null;
  } catch {
    return null;
  }
}

export function saveSession(s: SavedSession) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage full or unavailable: the page still works, a reload just starts fresh */
  }
}

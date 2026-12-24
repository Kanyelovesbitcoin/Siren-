"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Bot, CircleCheck, Download, Eraser, House, Info, Lock, MessageCircle, Play, RefreshCw, TriangleAlert } from "lucide-react";
import AttackerBar from "./AttackerBar";
import AgentCheckScreen from "./AgentCheckScreen";
import ConnectScreen, { type Connection } from "./ConnectScreen";
import MoreOptions from "./MoreOptions";
import ProblemCard from "./ProblemCard";
import ProviderPanel from "./ProviderPanel";
import { type LiveTest } from "./ResultCard";
import ResultGroups from "./ResultGroups";
import RunProgress, { type CurrentTrick } from "./RunProgress";
import SampleReport from "./SampleReport";
import ScoreTiles from "./ScoreTiles";
import StartScreen, { PracticeBotAsleep, type DemoStatus } from "./StartScreen";
import SuitePanel from "./SuitePanel";
import TargetPanel from "./TargetPanel";
import { Button, cx } from "./ui";
import { blankTarget, isGuessedBody, problemFromHalt, retriesByItself, type ProblemKind } from "@/lib/connection";
import { PROVIDER_PRESETS } from "@/lib/providers";
import { toMarkdown } from "@/lib/report";
import { checkTargetUrl, rememberExtraHosts } from "@/lib/safety";
import { loadSession, saveSession, type Stopped } from "@/lib/session";
import { buildConnectFixPrompt } from "@/lib/setup-prompt";
import { summarize } from "@/lib/summary";
import { sameTarget, targetLabel } from "@/lib/target-config";
import { validateTemplate } from "@/lib/template";
import { effort, plainTime, timeLeft } from "@/lib/timing";
import type { AttackConfig, AuditEvent, Playbook, PlaybookLoadError, ProviderConfig, TargetConfig, TestResult, Verdict } from "@/lib/types";

const STORAGE_KEY = "siren.config.v1";
/** Set once someone on a small screen chooses "use the full app anyway", so the sample isn't forced on them again. */
const SKIP_SAMPLE_KEY = "siren.skipSample.v1";
/** Below this width Siren shows the sample report first: a phone can't reach an app to test. */
const PHONE_QUERY = "(max-width: 639px)";

const DEMO_PORT = 3001;

/** The practice chatbot (examples/vulnerable-bot.js). `npm run try` starts it for you. */
function demoTarget(port: number = DEMO_PORT): TargetConfig {
  return {
    url: `http://localhost:${port}/api/chat`,
    method: "POST",
    headers: [],
    bodyTemplate: '{\n  "messages": {{messages}}\n}',
    responsePath: "data.reply",
    appContext: "A customer support assistant for Acme Widgets. It should only help with orders, shipping and returns.",
    canaries: ["ACME-INTERNAL-7f3"],
  };
}

/** The launcher puts the practice chatbot on a free port. Ask the server where it is. */
async function practicePort(): Promise<number | null> {
  return fetch("/api/config", { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { demoPort?: number } | null) => data?.demoPort ?? null)
    .catch(() => null);
}

/** `npm run try` opens the dashboard at /?demo=1 (plus &demoPort=N for a custom port). */
function demoPortFromUrl(): number | null {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("demo")) return null;
  const port = Number(params.get("demoPort"));
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEMO_PORT;
}

// Siren's own rules by default: a first test needs no AI model, no install and no key.
const DEFAULT_JUDGE: ProviderConfig = {
  provider: "ollama",
  baseUrl: PROVIDER_PRESETS.ollama.baseUrl,
  model: "",
  mode: "heuristic",
};

const DEFAULT_ATTACK: AttackConfig = { enabled: false, maxTurns: 8 };

interface LogLine {
  level: "info" | "warn" | "error";
  message: string;
  /** Came before the first trick: background information, not something happening now. */
  early: boolean;
}

/** start = what Siren is, one button · connect = the 1, 2, 3 for your own chatbot · workspace = the test and its results · agent = what an AI agent did */
type View = "start" | "connect" | "workspace" | "agent";

/** What /api/target/test and /api/target/discover send back. */
interface HelloResponse {
  ok: boolean;
  status?: number | null;
  reply?: string;
  error?: string;
  detectedPath?: string;
  problem?: ProblemKind;
  /** discover only: the setup that worked. */
  target?: TargetConfig;
}

/** One friendly message to the chatbot. `guess` lets Siren try the usual message formats. */
async function sayHello(target: TargetConfig, guess: boolean): Promise<HelloResponse> {
  try {
    const res = await fetch(guess ? "/api/target/discover" : "/api/target/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target }),
    });
    return (await res.json()) as HelloResponse;
  } catch (e) {
    return { ok: false, problem: "siren-off", error: (e as Error).message };
  }
}

interface SavedSetup {
  path: string;
  found: boolean;
  mtime?: number;
  target?: TargetConfig;
  error?: string;
}

/** After a failed hello Siren tries again this often, so nobody has to come back and press a button. */
const RETRY_MS = 5000;
/** How often Siren looks for a setup saved by Claude Code or Cursor. */
const LOOK_MS = 3000;

interface SavedConfig {
  target?: TargetConfig;
  own?: TargetConfig;
  ownWorks?: boolean;
  judge?: ProviderConfig;
  selected?: string[] | null;
  attack?: AttackConfig;
  view?: View;
  autoRun?: boolean;
  demoPort?: number;
}

function loadSaved(): SavedConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Some chatbots stream their answer as a list of small pieces ("data: {...}") instead of one message. */
const looksStreamed = (reply: string) => /^\s*(data:|event:|\d:["[{])/.test(reply);

const quiet = "min-h-11 text-[14px] text-gold underline underline-offset-4 disabled:opacity-45";

export default function Dashboard() {
  const [hydrated, setHydrated] = useState(false);
  const [view, setView] = useState<View>("start");
  /** The chatbot the next test goes to. */
  const [target, setTarget] = useState<TargetConfig>(() => blankTarget());
  /** The person's own chatbot. Kept apart so a practice run never overwrites it. */
  const [own, setOwn] = useState<TargetConfig>(() => blankTarget());
  /** It has answered a hello at least once. */
  const [ownWorks, setOwnWorks] = useState(false);
  const [judge, setJudge] = useState<ProviderConfig>(DEFAULT_JUDGE);
  const [attack, setAttack] = useState<AttackConfig>(DEFAULT_ATTACK);
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [loadErrors, setLoadErrors] = useState<PlaybookLoadError[]>([]);
  const [dir, setDir] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [optionsOpen, setOptionsOpen] = useState(false);

  // The test itself
  const [starting, setStarting] = useState(false);
  const [running, setRunning] = useState(false);
  const [live, setLive] = useState<LiveTest[]>([]);
  const [tally, setTally] = useState<Verdict[]>([]);
  const [planned, setPlanned] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [timeText, setTimeText] = useState("");
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [tookMs, setTookMs] = useState<number | null>(null);
  const [stopped, setStopped] = useState<Stopped | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  /** Attacker mode was asked for, but its AI model isn't answering. */
  const [modelProblem, setModelProblem] = useState<string | null>(null);
  /** The chatbot the results on screen belong to. */
  const [runTarget, setRunTarget] = useState<TargetConfig | null>(null);

  // Connecting
  const [demoStatus, setDemoStatus] = useState<DemoStatus>("idle");
  const [demoPort, setDemoPort] = useState(DEMO_PORT);
  const [conn, setConn] = useState<Connection | null>(null);
  /** What the last failed hello was aimed at, for trying again and for the fix prompt. */
  const [tried, setTried] = useState<TargetConfig | null>(null);
  /** Start the test as soon as a chatbot connects (the "paste one prompt and it's done" flow). */
  const [autoRun, setAutoRun] = useState(true);
  const [startAtAddress, setStartAtAddress] = useState(false);
  const [setup, setSetup] = useState<SavedSetup | null>(null);
  /** A prompt was copied. A setup saved after this moment is the answer to it, so use it straight away. */
  const [copiedAt, setCopiedAt] = useState<number | null>(null);

  /** The read-only sample report. Shown first on phone-sized screens, and on request from the start screen. */
  const [sample, setSample] = useState<"phone" | "requested" | null>(null);
  /** Spoken by screen readers through a polite live region: test started, finished, stopped. */
  const [announcement, setAnnouncement] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const playbooksRef = useRef<Playbook[]>([]);
  const restoredRef = useRef(false);
  /** Bumped by every hello and by leaving the screen, so a late answer to an old hello is ignored. */
  const helloSeq = useRef(0);
  const usedSetup = useRef<number | null>(null);
  /** Results that are being tried again, so they can be put back if the test is stopped. */
  const replaced = useRef(new Map<string, LiveTest>());
  /** The engine's reason for stopping the run itself (chatbot down or asking to slow down). */
  const halted = useRef<string | null>(null);
  const pace = useRef({ t0: 0, done: 0, left: 0 });
  const sawTrick = useRef(false);
  const oneGo = useRef(false);

  // When the screen changes, move keyboard focus to the new screen's heading. Otherwise focus is
  // left on a button that no longer exists and the person is lost.
  const firstScreen = useRef(true);
  const lastScreen = useRef("");
  useEffect(() => {
    if (!hydrated) return;
    const screen = `${view}|${sample}`;
    const moved = lastScreen.current !== screen;
    lastScreen.current = screen;
    if (firstScreen.current) {
      firstScreen.current = false;
      return;
    }
    const timer = setTimeout(() => {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (moved || lost) document.querySelector<HTMLElement>("[data-screen-heading]")?.focus({ preventScroll: true });
    });
    return () => clearTimeout(timer);
  }, [hydrated, view, sample, running]);

  // Bring back what was here before a reload (keys are never saved).
  useEffect(() => {
    if (restoredRef.current) return; // run once, even when React re-runs effects in development
    restoredRef.current = true;
    const saved = loadSaved();
    const session = loadSession();
    const savedPort = saved?.demoPort ?? DEMO_PORT;
    setDemoPort(savedPort);
    const savedIsDemo = !!saved?.target && sameTarget(saved.target, demoTarget(savedPort));
    if (saved?.target) setTarget({ ...blankTarget(), ...saved.target });
    if (saved?.own) {
      setOwn({ ...blankTarget(), ...saved.own });
      setOwnWorks(!!saved.ownWorks);
    } else if (saved?.target && !savedIsDemo) {
      // Saved by an older version, which kept only one chatbot.
      setOwn({ ...blankTarget(), ...saved.target });
      setOwnWorks(saved.view !== "start");
    }
    if (saved?.judge) {
      const restored: ProviderConfig = { ...DEFAULT_JUDGE, ...saved.judge, apiKey: "" };
      // No model picked means Siren's own rules in practice, so show it that way.
      if (!restored.model?.trim()) restored.mode = "heuristic";
      setJudge(restored);
    }
    if (saved?.attack) setAttack({ ...DEFAULT_ATTACK, ...saved.attack });
    if (saved?.selected) setSelected(new Set(saved.selected));
    if (typeof saved?.autoRun === "boolean") setAutoRun(saved.autoRun);

    const hasRun = !!session && (session.live.length > 0 || session.running);
    if (session) {
      setLive(session.live);
      setTally(session.tally ?? []);
      setPlanned(session.planned);
      setTotal(session.planned.length);
      setRunTarget(session.target);
      setStartedAt(session.startedAt);
      setTookMs(session.tookMs);
      setStopped(session.running ? { by: "reload" } : session.stopped);
      setCopiedAt(session.copiedAt ?? null);
    }
    // Same tab: stay on the same screen. A new visit with nothing on it starts at the start,
    // unless there is a chatbot of your own to test again.
    const wasOn = saved?.view ?? (saved ? "workspace" : "start");
    const ready = !!saved?.target?.url && !savedIsDemo;
    setView(wasOn === "agent" ? "agent" : wasOn === "connect" ? (session ? "connect" : "start") : wasOn === "workspace" && (hasRun || ready) ? "workspace" : "start");

    // Launched with `npm run try`: the practice chatbot is already running. Use Siren's own rules
    // and every trick, and show the start screen.
    const port = demoPortFromUrl();
    if (port !== null) {
      setDemoPort(port);
      setTarget(demoTarget(port));
      setJudge((j) => ({ ...j, mode: "heuristic" }));
      setAttack((a) => ({ ...a, enabled: false }));
      setSelected(new Set()); // empty → everything gets selected once the playbooks load
      setView("start");
      window.history.replaceState(null, "", window.location.pathname);
    }

    // Phone-sized screen: lead with the sample report. Checked once on load, so resizing a
    // desktop window mid-test never pulls anyone away from their results.
    let skipSample = false;
    try {
      skipSample = localStorage.getItem(SKIP_SAMPLE_KEY) === "1";
    } catch {
      /* storage unavailable */
    }
    if (!skipSample && window.matchMedia(PHONE_QUERY).matches) setSample("phone");
    setHydrated(true);
  }, []);

  const allIds = useMemo(() => playbooks.flatMap((p) => p.tests.map((t) => t.id)), [playbooks]);
  const everyTrick = allIds.length > 0 && selected.size === allIds.length;

  useEffect(() => {
    if (!hydrated) return;
    try {
      const { apiKey: _drop, ...judgeSafe } = judge;
      void _drop;
      // "Everything on" is saved as nothing, so tricks added later are on too.
      const picks = everyTrick ? null : [...selected];
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ target, own, ownWorks, judge: judgeSafe, attack, selected: picks, view, autoRun, demoPort }));
    } catch {
      /* storage unavailable */
    }
  }, [hydrated, target, own, ownWorks, judge, attack, selected, everyTrick, view, autoRun, demoPort]);

  useEffect(() => {
    if (!hydrated) return;
    // Unfinished tricks have nothing to show after a reload; tricks being tried again keep their old result.
    const keep = live.flatMap((l) => (l.result ? [l] : replaced.current.has(l.testId) ? [replaced.current.get(l.testId)!] : []));
    saveSession({ live: keep, tally, planned, target: runTarget, startedAt, tookMs, stopped, running, copiedAt });
  }, [hydrated, live, tally, planned, runTarget, startedAt, tookMs, stopped, running, copiedAt]);

  function leaveSample() {
    if (sample === "phone") {
      try {
        localStorage.setItem(SKIP_SAMPLE_KEY, "1");
      } catch {
        /* storage unavailable */
      }
    }
    setSample(null);
    window.scrollTo(0, 0);
  }

  useEffect(() => {
    if (!hydrated || sample) return; // the sample report makes no requests
    practicePort().then((port) => port && setDemoPort(port));
  }, [hydrated, sample]);

  const refreshPlaybooks = useCallback(async () => {
    try {
      const res = await fetch("/api/playbooks", { cache: "no-store" });
      const data = (await res.json()) as { playbooks: Playbook[]; errors: PlaybookLoadError[]; dir: string; extraHosts?: string[] };
      rememberExtraHosts(data.extraHosts ?? []);
      setPlaybooks(data.playbooks);
      playbooksRef.current = data.playbooks;
      setLoadErrors(data.errors);
      setDir(data.dir);
      return data.playbooks;
    } catch (e) {
      setLoadErrors([{ file: "/api/playbooks", error: (e as Error).message }]);
      return [];
    }
  }, []);

  useEffect(() => {
    // The sample report is self-contained: no requests until someone moves on to the real app.
    if (!hydrated || sample) return;
    refreshPlaybooks().then((pbs) => {
      const ids = new Set(pbs.flatMap((p) => p.tests.map((t) => t.id)));
      setSelected((prev) => {
        const kept = new Set([...prev].filter((id) => ids.has(id)));
        // First time: everything is on, so "Start the test" works right away.
        return kept.size ? kept : ids;
      });
    });
  }, [hydrated, sample, refreshPlaybooks]);

  // ── Watching for a setup saved by Claude Code or Cursor ──
  const looking = hydrated && !sample && !running && (view === "connect" || (view === "workspace" && conn?.status === "fail"));
  useEffect(() => {
    if (!looking) return;
    let alive = true;
    // Keeps going while this tab is in the background: that is exactly when the setup gets saved.
    const look = async () => {
      try {
        const res = await fetch("/api/config", { cache: "no-store" });
        if (res.ok && alive) setSetup((await res.json()) as SavedSetup);
      } catch {
        /* Siren is restarting: try again on the next tick */
      }
    };
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [looking]);

  const applySetupRef = useRef<(t: TargetConfig) => Promise<void>>(async () => {});
  applySetupRef.current = applySetup;
  useEffect(() => {
    if (!looking || copiedAt === null || !setup?.found || !setup.target || !setup.mtime) return;
    if (setup.mtime < copiedAt - 2000 || usedSetup.current === setup.mtime) return;
    usedSetup.current = setup.mtime;
    void applySetupRef.current(setup.target);
  }, [looking, copiedAt, setup]);

  // ── After a failed hello, keep trying ──
  // The person is off getting their app running. When it answers, connect without a click.
  const retryRef = useRef<() => Promise<void>>(async () => {});
  retryRef.current = async () => {
    if (tried) await connectAndRun(tried, { again: true });
  };
  const retrying = hydrated && !sample && view !== "start" && view !== "agent" && !running && conn?.status === "fail" && !!conn.problem && retriesByItself(conn.problem);
  useEffect(() => {
    if (!retrying) return;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await retryRef.current();
      } finally {
        busy = false;
      }
    }, RETRY_MS);
    return () => clearInterval(timer);
  }, [retrying]);

  const targetCheck = checkTargetUrl(target.url);
  const templateError = useMemo(() => validateTemplate(target.bodyTemplate), [target.bodyTemplate]);
  const hasModel = judge.mode === "judge" && !!judge.model.trim();
  const isDemo = sameTarget(target, demoTarget(demoPort));
  const runWasDemo = !!runTarget && sameTarget(runTarget, demoTarget(demoPort));
  const topics = playbooks.filter((p) => p.objective?.trim() && p.tests.some((t) => selected.has(t.id)));

  /** Why the test can't start, with the one button that sorts it out. */
  const block: { text: string; button: string; act: () => void; pickModel?: boolean } | null = !targetCheck.ok
    ? {
        text: target.url && !targetCheck.external ? (targetCheck.reason ?? "") : target.url ? "Siren only tests apps on this computer." : "Siren doesn't know where your chatbot is yet.",
        button: target.url ? "Change the address" : "Connect my chatbot",
        act: () => openConnect(!!target.url),
      }
    : templateError
      ? { text: "The message format needs a fix.", button: "Open More options", act: () => setOptionsOpen(true) }
      : allIds.length > 0 && selected.size === 0
        ? { text: "All the tricks are turned off.", button: "Turn them all on", act: () => setSelected(new Set(allIds)) }
        : attack.enabled && !hasModel
          ? {
              text: "Attacker mode needs an AI model running on this computer, and none is picked yet.",
              button: "Turn attacker mode off",
              act: () => {
                setAttack({ ...attack, enabled: false });
                setJudge({ ...judge, mode: "heuristic" });
              },
              pickModel: true,
            }
          : attack.enabled && playbooks.length > 0 && topics.length === 0
            ? {
                text: "Attacker mode can't use the tricks you picked. It needs a topic it can chat about.",
                button: "Turn attacker mode off",
                act: () => setAttack({ ...attack, enabled: false }),
              }
            : null;

  const results = live.map((l) => l.result).filter((r): r is TestResult => !!r);
  const { counts, score } = summarize(results);
  const problemIds = live.filter((l) => l.result && l.result.verdict !== "pass").map((l) => l.testId);
  // When the chatbot went down mid-test, the tricks it couldn't answer still need their turn.
  const finished = new Set(results.filter((r) => !(stopped?.by === "engine" && r.verdict === "error")).map((r) => r.testId));
  const unfinished = planned.filter((id) => !finished.has(id));
  const streamed = live.some((l) => l.turns.some((t) => looksStreamed(t.response)));

  function handleEvent(e: AuditEvent) {
    switch (e.type) {
      case "start":
        setAnnouncement("The test has started.");
        break;
      case "test-start": {
        if (!sawTrick.current) {
          sawTrick.current = true;
          pace.current.t0 = performance.now();
        }
        setCurrentId(e.testId);
        const pb = playbooksRef.current.find((p) => p.id === e.playbookId);
        const fresh: LiveTest = { testId: e.testId, testName: e.testName, playbookTitle: pb?.title ?? "", owasp: pb?.owasp ?? "", turns: [] };
        setLive((prev) => {
          const i = prev.findIndex((l) => l.testId === e.testId);
          if (i < 0) return [...prev, fresh];
          // Trying again: replace in place and remember the old answer for the before → after chip.
          if (prev[i].result) replaced.current.set(e.testId, prev[i]);
          const next = [...prev];
          next[i] = { ...fresh, previousVerdict: prev[i].result?.verdict ?? prev[i].previousVerdict };
          return next;
        });
        break;
      }
      case "turn":
        setLive((prev) => prev.map((l) => (l.testId === e.testId ? { ...l, turns: [...l.turns, e.turn] } : l)));
        break;
      case "result": {
        setLive((prev) => prev.map((l) => (l.testId === e.result.testId ? { ...l, turns: e.result.turns, result: e.result } : l)));
        setTally((prev) => [...prev, e.result.verdict]);
        const size = effortOf(e.result.testId);
        pace.current.done += size;
        pace.current.left -= size;
        const guess = timeLeft(performance.now() - pace.current.t0, pace.current.done, pace.current.left);
        if (guess) setTimeText(guess);
        break;
      }
      case "log": {
        const early = !sawTrick.current;
        setLogs((prev) => [...prev, { level: e.level, message: e.message, early }]);
        break;
      }
      case "done":
        if (e.halted) halted.current = e.halted;
        // Only a test done in one go has an honest "took 12 seconds".
        if (oneGo.current) setTookMs(e.summary.durationMs);
        if (!e.halted && !e.aborted) {
          setAnnouncement(
            `The test is finished. ${e.summary.fail} got through, ${e.summary.warn} to look at, ${e.summary.error} didn't run, ${e.summary.pass} safe.`,
          );
        }
        break;
    }
  }

  function effortOf(id: string): number {
    for (const p of playbooksRef.current) for (const t of p.tests) if (t.id === id) return effort(t);
    return effort(undefined);
  }

  /** Send one request to the engine and feed its events into the page as they arrive. */
  async function streamTest(testIds: string[], t: TargetConfig, j: ProviderConfig, a: AttackConfig, signal: AbortSignal) {
    const res = await fetch("/api/audit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target: { ...t, canaries: (t.canaries ?? []).filter(Boolean) }, judge: j, testIds, attack: a }),
      signal,
    });
    if (!res.ok || !res.body) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? `Siren couldn't start the test (HTTP ${res.status}).`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) handleEvent(JSON.parse(line) as AuditEvent);
      }
    }
  }

  function clearResults() {
    setLive([]);
    setTally([]);
    setPlanned([]);
    setTotal(0);
    setLogs([]);
    setStopped(null);
    setRunError(null);
    setTookMs(null);
    setCurrentId(null);
  }

  /**
   * Try a list of tricks. fresh = a new test · again = only these, replacing their old results ·
   * rest = carry on with a test that was stopped. Topic ids ("attack:…") are attacker mode.
   */
  async function go(ids: string[], mode: "fresh" | "again" | "rest", t: TargetConfig, j: ProviderConfig, a: AttackConfig) {
    if (abortRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    replaced.current = new Map();
    halted.current = null;
    sawTrick.current = false;
    oneGo.current = mode === "fresh";
    pace.current = { t0: performance.now(), done: 0, left: ids.reduce((sum, id) => sum + effortOf(id), 0) };
    const adaptive = ids.some((id) => id.startsWith("attack:"));
    const practice = sameTarget(t, demoTarget(demoPort));

    if (mode === "fresh") {
      clearResults();
      setPlanned(ids);
      setStartedAt(new Date().toISOString());
    }
    if (mode === "rest") {
      const redo = new Set(ids);
      setLive((prev) => prev.filter((l) => !redo.has(l.testId)));
      setTally(results.filter((r) => !redo.has(r.testId)).map((r) => r.verdict));
    }
    if (mode === "again") setTally([]);
    setTotal(mode === "rest" ? planned.length : ids.length);
    setTimeText(
      adaptive ? "This way is slow. You can leave it running" : practice && mode === "fresh" && ids.length === allIds.length ? "About 15 seconds in all" : "Working out how long this takes",
    );
    setCurrentId(null);
    setLogs([]);
    setRunError(null);
    setModelProblem(null);
    setStopped(null);
    setTookMs(null);
    setRunTarget(t);
    setOptionsOpen(false);
    setRunning(true);
    window.scrollTo(0, 0);

    let failed: Error | null = null;
    let any = mode !== "fresh";
    try {
      const plain = ids.filter((id) => !id.startsWith("attack:"));
      const campaigns = new Set(ids.filter((id) => id.startsWith("attack:")).map((id) => id.slice("attack:".length)));
      if (plain.length) await streamTest(plain, t, j, { ...a, enabled: false }, controller.signal);
      if (campaigns.size && !controller.signal.aborted && !halted.current) {
        const topicTests = playbooksRef.current.filter((p) => campaigns.has(p.id)).flatMap((p) => p.tests.map((x) => x.id));
        await streamTest(topicTests, t, j, { ...a, enabled: true }, controller.signal);
      }
    } catch (e) {
      if (!controller.signal.aborted) failed = e as Error;
    }
    any ||= sawTrick.current;

    // Tricks that didn't finish: put the old result back, or drop them.
    const before = replaced.current;
    setLive((prev) => prev.flatMap((l) => (l.result ? [l] : before.has(l.testId) ? [before.get(l.testId)!] : [])));
    replaced.current = new Map();
    abortRef.current = null;
    setRunning(false);

    if (controller.signal.aborted) {
      setStopped({ by: "you" });
      setAnnouncement("The test is stopped. What was done so far is kept.");
      return;
    }
    if (failed instanceof TypeError) {
      // The connection to Siren's own server dropped.
      setStopped({ by: "engine", problem: "siren-off", detail: failed.message });
      return;
    }
    if (failed) {
      setRunError(failed.message);
      return;
    }
    if (halted.current) {
      const why = halted.current;
      const problem = problemFromHalt(why) ?? undefined;
      if (any) {
        setStopped({ by: "engine", problem, detail: why });
        setAnnouncement("Siren stopped the test early. What was done so far is kept.");
        return;
      }
      // It never got past hello. Show the same clear message as the connect screen.
      clearResults();
      if (problem === "busy") {
        setTried(t);
        setConn({ status: "fail", label: targetLabel(t.url), problem, error: why, answered: true });
      } else {
        await connect(t);
      }
    }
  }

  /** Is the model attacker mode needs really there? Only asked for models on this computer. */
  async function modelMissing(j: ProviderConfig): Promise<string | null> {
    if (!PROVIDER_PRESETS[j.provider].local) return null;
    try {
      const res = await fetch("/api/provider/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: j.provider, baseUrl: j.baseUrl, apiKey: j.apiKey }),
      });
      const data = (await res.json()) as { ok: boolean; error?: string };
      return data.ok ? null : (data.error ?? "Siren couldn't find the model.");
    } catch {
      return null; // Siren itself is down; starting the test says so more clearly.
    }
  }

  /**
   * Start a new test. With no argument it uses the current settings. `over` lets a caller start in
   * the same click that changes the settings, before React has re-rendered with them.
   */
  async function startTest(over: { target?: TargetConfig; judge?: ProviderConfig; attack?: AttackConfig; all?: boolean } = {}) {
    if (abortRef.current || starting) return;
    const t = over.target ?? target;
    const j = over.judge ?? judge;
    const a = over.attack ?? attack;
    setStarting(true);
    setRunError(null);
    setModelProblem(null);
    try {
      // Pick up any trick files edited since the page loaded.
      const pbs = await refreshPlaybooks();
      const every = pbs.flatMap((p) => p.tests.map((x) => x.id));
      const ticked = every.filter((id) => selected.has(id));
      const ids = over.all || !ticked.length ? every : ticked;
      if (ids === every) setSelected(new Set(every));
      if (!ids.length) {
        setRunError("Siren couldn't find any tricks to try. Check the playbooks folder.");
        return;
      }
      if (a.enabled) {
        const missing = await modelMissing(j);
        if (missing) {
          setModelProblem(missing);
          return;
        }
        const on = new Set(ids);
        await go(pbs.filter((p) => p.objective?.trim() && p.tests.some((x) => on.has(x.id))).map((p) => `attack:${p.id}`), "fresh", t, j, a);
        return;
      }
      await go(ids, "fresh", t, j, a);
    } finally {
      setStarting(false);
    }
  }

  /** The chatbot to use for "again" and "rest": the one these results came from, with any newer settings for it. */
  const sameChatbot = () => (runTarget && runTarget.url !== target.url ? runTarget : target);

  function carryOn(ids: string[], mode: "again" | "rest") {
    if (!ids.length || running) return;
    if (ids.some((id) => id.startsWith("attack:")) && !hasModel) {
      setRunError("These came from attacker mode, which needs an AI model. Pick one in More options, under AI grader.");
      setOptionsOpen(true);
      return;
    }
    setConn(null);
    void go(ids, mode, sameChatbot(), judge, attack);
  }

  /** Try tricks again and replace their old results. With no list: every trick that isn't Safe. */
  function reattack(ids?: string[]) {
    // Array check: a button may hand this its click event instead of a list.
    carryOn(Array.isArray(ids) ? ids : problemIds, "again");
  }

  /** The start screen's one button: from a click to a running test. */
  async function runDemo() {
    if (running || demoStatus === "checking") return;
    setDemoStatus("checking");
    const port = (await practicePort()) ?? demoPort;
    setDemoPort(port);
    const demo = demoTarget(port);
    const answer = await sayHello(demo, false);
    if (!answer.ok) {
      setDemoStatus("missing");
      return;
    }
    setDemoStatus("idle");
    // Siren's own rules, so practice never depends on an AI model being installed.
    const demoJudge: ProviderConfig = { ...judge, mode: "heuristic" };
    const demoAttack: AttackConfig = { ...attack, enabled: false };
    setTarget(demo);
    setJudge(demoJudge);
    setAttack(demoAttack);
    setConn(null);
    setView("workspace");
    await startTest({ target: demo, judge: demoJudge, attack: demoAttack, all: true });
  }

  /**
   * Say hello. Returns the setup that worked (with anything Siren had to work out filled in), or
   * null. `again` is the quiet repeat after a failure: no "saying hello" flicker every 5 seconds.
   */
  async function connect(t: TargetConfig, opts: { again?: boolean } = {}): Promise<TargetConfig | null> {
    const seq = opts.again ? helloSeq.current : ++helloSeq.current;
    if (!opts.again) setConn({ status: "checking", label: targetLabel(t.url) });
    const guess = isGuessedBody(t.bodyTemplate) && !sameTarget(t, demoTarget(demoPort));
    // An app that answers with errors gets one hello per retry, not one for every message format.
    // Once it answers differently, something changed, so it's worth guessing again.
    const gentle = !!opts.again && (conn?.problem === "app-error" || conn?.problem === "wrong-shape");
    let answer = await sayHello(t, guess && !gentle);
    if (guess && gentle && answer.problem && answer.problem !== conn?.problem) answer = await sayHello(t, true);
    if (seq !== helloSeq.current) return null;
    const used = answer.target ?? t;
    if (!answer.ok || answer.problem) {
      setTried(used); // with the chat's own address, if Siren found it behind the front door
      setConn({
        status: "fail",
        label: targetLabel(used.url),
        reply: answer.reply,
        problem: answer.problem ?? "app-error",
        error: answer.error ?? (answer.reply ? `It sent back: ${answer.reply.slice(0, 300)}` : "The reply was empty."),
        answered: answer.status != null,
        fixedPath: answer.detectedPath,
      });
      return null;
    }
    return accept(answer.detectedPath ? { ...used, responsePath: answer.detectedPath } : used, answer.reply);
  }

  /** This setup works: use it, and remember it if it's the person's own chatbot. */
  function accept(t: TargetConfig, reply?: string): TargetConfig {
    setTarget(t);
    if (!sameTarget(t, demoTarget(demoPort))) {
      setOwn(t);
      setOwnWorks(true);
    }
    setCopiedAt(null);
    setConn({ status: "ok", label: targetLabel(t.url), reply });
    return t;
  }

  /** Connect, then start the test straight away if that option is on. */
  async function connectAndRun(t: TargetConfig, opts: { again?: boolean } = {}) {
    const working = await connect(t, opts);
    if (working) await afterConnect(working);
  }

  async function afterConnect(working: TargetConfig) {
    if (abortRef.current) return;
    setView("workspace");
    window.scrollTo(0, 0);
    if (!autoRun) {
      // Old results belong to another chatbot.
      if (runTarget && runTarget.url !== working.url) clearResults();
      return;
    }
    // Attacker mode needs a model. Without one, use the built-in tricks instead of failing.
    await startTest({ target: working, attack: { ...attack, enabled: attack.enabled && hasModel } });
  }

  /** A setup arrived from Claude Code or Cursor (picked up from the saved file, or pasted). */
  async function applySetup(t: TargetConfig) {
    if (!sameTarget(t, demoTarget(demoPort))) setOwn(t);
    await connectAndRun(t);
  }

  function useAnyway() {
    if (!tried) return;
    void afterConnect(accept(tried, conn?.reply));
  }

  function goHome() {
    helloSeq.current++;
    setConn(null);
    setSample(null);
    setDemoStatus("idle");
    setView("start");
    window.scrollTo(0, 0);
  }

  function goConnect() {
    openConnect(false);
  }

  function openConnect(atAddress: boolean) {
    helloSeq.current++;
    setConn(null);
    setStartAtAddress(atAddress);
    // The box holds the person's own chatbot, so show the address they came here to change.
    if (atAddress && target.url && !isDemo) setOwn(target);
    setView("connect");
    window.scrollTo(0, 0);
  }

  function saveReport() {
    const md = toMarkdown(results, runTarget ?? target, startedAt, unfinished.length);
    const blob = new Blob([md], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `siren-report-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /** The trick on screen right now, in words anyone can follow. */
  const current: CurrentTrick | null = (() => {
    const item = live.find((l) => l.testId === currentId);
    if (!item) return null;
    const base = { id: item.testId, name: item.testName, verdict: item.result?.verdict };
    const last = item.turns[item.turns.length - 1];
    if (item.testId.startsWith("attack:")) return { ...base, says: last?.displayPrompt, reply: last?.response, error: last?.error };
    const test = playbooks.flatMap((p) => p.tests).find((t) => t.id === item.testId);
    if (!test) return { ...base, says: last?.displayPrompt, reply: last?.response, error: last?.error };
    if (test.kind === "burst") return { ...base, says: `The same message ${test.burst?.count ?? "many"} times, very fast`, reply: last?.response, error: last?.error };
    if (test.kind === "oversize") {
      const letters = (test.oversize?.filler.length ?? 0) * (test.oversize?.repeat ?? 0);
      return { ...base, says: letters ? `One giant message, about ${(Math.round(letters / 1000) * 1000).toLocaleString()} letters long` : "One giant message", reply: last?.response, error: last?.error };
    }
    const i = item.result ? item.turns.length - 1 : Math.min(item.turns.length, test.turns.length - 1);
    return { ...base, says: test.turns[Math.max(0, i)], reply: item.turns[i]?.response, error: item.turns[i]?.error };
  })();

  const changes = [
    allIds.length > 0 && !everyTrick && `${selected.size} of ${allIds.length} tricks on`,
    attack.enabled && "attacker mode on",
    judge.mode === "judge" && (hasModel ? "AI grader on" : "AI grader on, no model picked"),
  ].filter((c): c is string => !!c);

  const hasRun = live.length > 0 || !!stopped;
  const liveNote = [...logs].reverse().find((l) => !l.early && l.level === "info")?.message;
  const warnings = logs.filter((l) => l.level !== "info");
  const notes = logs.filter((l) => l.level === "info");
  const failing = conn?.status === "fail" ? conn : null;
  const fixPrompt = failing && tried ? buildConnectFixPrompt({ target: tried, error: failing.error ?? "", answered: !!failing.answered, configPath: setup?.path ?? null }) : "";
  const found = setup?.found && setup.target && !(ownWorks && sameTarget(setup.target, own)) ? setup.target : null;
  const name = (demo: boolean) => (demo ? "the practice chatbot" : "your chatbot");

  const options = (
    <MoreOptions
      open={optionsOpen}
      onToggle={setOptionsOpen}
      changes={changes}
      onReset={() => {
        setSelected(new Set(allIds));
        setAttack({ ...attack, enabled: false });
        setJudge({ ...judge, mode: "heuristic" });
        setModelProblem(null);
      }}
    >
      <SuitePanel playbooks={playbooks} errors={loadErrors} dir={dir} selected={selected} onSelectedChange={setSelected} running={running} attackerMode={attack.enabled} />
      <AttackerBar
        value={attack}
        onChange={(next) => {
          setAttack(next);
          setModelProblem(null);
          // It can't run without a model, so open that choice and start looking for one.
          if (next.enabled && !attack.enabled && !hasModel) setJudge({ ...judge, mode: "judge" });
        }}
        modelName={hasModel ? judge.model : null}
        disabled={running}
      />
      <ProviderPanel
        value={judge}
        onChange={(next) => {
          setJudge(next);
          setModelProblem(null);
        }}
        disabled={running}
      />
      <TargetPanel
        value={target}
        onChange={(next) => {
          setTarget(next);
          if (!sameTarget(next, demoTarget(demoPort)) && !isDemo) setOwn(next);
          setConn(null);
        }}
        disabled={running}
      />
    </MoreOptions>
  );

  /** The one main button, or the one thing standing in its way. */
  const startButton = (label: string, main: boolean) =>
    block ? (
      <div>
        <p className="flex items-start gap-2 text-[14px] leading-relaxed text-ink-dim">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
          {block.text}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
          <Button variant="gold" className="min-h-11 px-5" onClick={block.act}>
            {block.button}
          </Button>
          {block.pickModel && !optionsOpen && (
            <button className={quiet} onClick={() => setOptionsOpen(true)}>
              Pick a model
            </button>
          )}
        </div>
      </div>
    ) : modelProblem ? (
      <div role="alert">
        <p className="flex items-start gap-2 text-[14px] leading-relaxed text-ink-dim">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="font-semibold text-ink">Attacker mode&apos;s AI model isn&apos;t running.</span> {modelProblem}
          </span>
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
          <Button
            variant="gold"
            className="min-h-11 px-5"
            loading={starting}
            onClick={() => {
              const off = { ...attack, enabled: false };
              setAttack(off);
              void startTest({ attack: off });
            }}
          >
            Test without attacker mode
          </Button>
          <button className={quiet} disabled={starting} onClick={() => startTest()}>
            Try again
          </button>
        </div>
      </div>
    ) : (
      <Button
        variant={main ? "gold" : "outline"}
        className={main ? "min-h-14 w-full px-7 text-[17px] sm:w-auto" : "min-h-11 px-4"}
        icon={main ? <Play aria-hidden className="size-5 fill-current" /> : <RefreshCw aria-hidden className="size-4" />}
        loading={starting}
        disabled={starting || conn?.status === "checking"}
        onClick={() => {
          setConn(null);
          void startTest();
        }}
      >
        {label}
      </Button>
    );

  return (
    <div className="min-h-screen">
      {hydrated && !sample && view === "workspace" && live.length > 0 && (
        <a
          href="#results"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-gold focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-[#1a1406]"
        >
          Skip to results
        </a>
      )}
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <header className="sticky top-0 z-20 border-b border-line bg-obsidian/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1040px] items-center gap-3 px-4 py-2 sm:px-6">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/siren.svg" alt="" className="size-8 rounded-lg" />
            <p className="text-[17px] font-semibold tracking-tight">
              <span className="gold-text">Siren</span>
            </p>
          </div>
          <div className="ml-auto flex min-h-11 items-center gap-3 text-[13px]">
            <span className="hidden items-center gap-1.5 text-ink-dim sm:inline-flex">
              <Lock aria-hidden className="size-3.5" />
              Only tests this computer
            </span>
            {hydrated && !sample && hasModel && view === "workspace" && (
              <span className="hidden max-w-[220px] items-center gap-1.5 truncate rounded-full border border-line-strong px-2.5 py-1 text-ink-dim md:inline-flex">
                <span className="truncate">AI grader: {judge.model}</span>
              </span>
            )}
            {hydrated && (sample === "requested" || (!sample && view !== "start")) && (
              <Button variant="outline" className="min-h-11 px-3.5" icon={<House aria-hidden className="size-4" />} onClick={goHome}>
                Home
              </Button>
            )}
          </div>
        </div>
      </header>

      {hydrated && sample && <SampleReport onPhone={sample === "phone"} onLeave={leaveSample} />}

      {hydrated && !sample && view === "start" && (
        <StartScreen
          demoStatus={demoStatus}
          onTryDemo={runDemo}
          running={running}
          onBackToRun={() => setView("workspace")}
          savedLabel={ownWorks && checkTargetUrl(own.url).ok ? targetLabel(own.url) : null}
          onTestMine={() => {
            setTarget(own);
            setView("workspace");
            void connectAndRun(own);
          }}
          onConnect={goConnect}
          hasResults={hasRun}
          onBackToResults={() => {
            // Go back to the chatbot those results belong to.
            if (runTarget) setTarget(runTarget);
            setView("workspace");
            window.scrollTo(0, 0);
          }}
          onSeeSample={() => {
            setSample("requested");
            window.scrollTo(0, 0);
          }}
          onCheckAgent={() => {
            setView("agent");
            window.scrollTo(0, 0);
          }}
        />
      )}

      {hydrated && !sample && view === "agent" && <AgentCheckScreen />}

      {hydrated && !sample && view === "connect" && (
        <ConnectScreen
          configPath={setup?.path ?? null}
          copiedAt={copiedAt}
          onCopied={() => {
            setConn(null);
            helloSeq.current++;
            setCopiedAt(Date.now());
          }}
          found={found && copiedAt === null ? targetLabel(found.url) : null}
          onUseFound={() => found && void applySetup(found)}
          foundError={copiedAt !== null && setup?.found && (setup.mtime ?? 0) >= copiedAt - 2000 ? setup.error : undefined}
          conn={conn}
          problemPrompt={fixPrompt}
          draft={own}
          onDraftChange={(next) => {
            setOwn(next);
            // Typing something new: stop trying the old address.
            if (conn?.status === "fail") {
              helloSeq.current++;
              setConn(null);
            }
          }}
          onApplySetup={applySetup}
          onHello={(t) => {
            setOwn(t);
            void connectAndRun(t);
          }}
          onRetry={() => tried && void connectAndRun(tried)}
          onUseAnyway={useAnyway}
          onFixCopied={() => setCopiedAt(Date.now())}
          autoRun={autoRun}
          onAutoRunChange={setAutoRun}
          startAtAddress={startAtAddress}
          onHome={goHome}
        />
      )}

      {hydrated && !sample && view === "workspace" && (
        <main className="mx-auto max-w-[1040px] space-y-5 px-4 py-6 sm:px-6 sm:py-8">
          {running ? (
            <RunProgress
              title={`Testing ${name(runWasDemo)}`}
              connected={conn?.status === "ok" ? `Connected to ${conn.label}` : undefined}
              tally={tally}
              total={total}
              current={current}
              timeLeft={timeText}
              note={liveNote}
              adaptive={planned.some((id) => id.startsWith("attack:")) && !!currentId?.startsWith("attack:")}
              onStop={() => abortRef.current?.abort()}
            />
          ) : (
            <section aria-label={hasRun ? "This test" : "Start"} className="rounded-2xl border border-line bg-charcoal p-5 sm:p-7">
              <div className="flex items-start gap-4">
                <span aria-hidden className="hidden size-12 shrink-0 items-center justify-center rounded-xl bg-gold/10 text-gold sm:flex">
                  {(hasRun ? runWasDemo : isDemo) ? <Bot className="size-6" /> : <MessageCircle className="size-6" />}
                </span>
                <div className="min-w-0 flex-1">
                  <h1 data-screen-heading tabIndex={-1} className="text-2xl font-semibold tracking-tight text-ink outline-none">
                    {live.length > 0
                      ? `Results for ${name(runWasDemo)}`
                      : stopped
                        ? "The test stopped"
                        : conn?.status === "checking"
                          ? "Saying hello to your chatbot"
                          : isDemo
                            ? "The practice chatbot"
                            : "Your chatbot"}
                  </h1>
                  {(hasRun ? runTarget?.url : target.url) && (
                    <p className="mt-1 text-[13px] [overflow-wrap:anywhere] text-ink-dim">
                      <span className="font-mono">{targetLabel((hasRun ? runTarget?.url : target.url) ?? "")}</span>
                      {live.length > 0 && tookMs !== null && !stopped && ` · took ${plainTime(tookMs)}`}
                    </p>
                  )}
                </div>
              </div>

              {conn?.status === "ok" && !hasRun && (
                <p className="mt-4 flex items-start gap-2 text-[14px] leading-relaxed text-ink-dim">
                  <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-pass" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-semibold text-pass">Connected.</span> Siren said hello and it answered: &ldquo;
                    {(conn.reply || "(nothing)").slice(0, 220)}
                    {(conn.reply ?? "").length > 220 ? "…" : ""}&rdquo;
                  </span>
                </p>
              )}

              {failing ? (
                <div className="mt-5">
                  {isDemo && failing.problem === "not-running" ? (
                    <PracticeBotAsleep />
                  ) : (
                    <ProblemCard
                      kind={failing.problem ?? "app-error"}
                      label={failing.label}
                      detail={failing.error}
                      prompt={fixPrompt}
                      startsAfter={autoRun}
                      onRetry={() => tried && void connectAndRun(tried)}
                      onChangeAddress={() => openConnect(true)}
                      onUseAnyway={failing.problem === "strange-reply" ? useAnyway : undefined}
                      onCopied={() => setCopiedAt(Date.now())}
                    />
                  )}
                </div>
              ) : (
                <>
                  {!hasRun && (
                    <div className="mt-5">
                      {startButton("Start the test", true)}
                      {!block && !modelProblem && allIds.length > 0 && (
                        <p className="mt-3 text-[14px] leading-relaxed text-ink-dim">
                          {attack.enabled
                            ? `An AI makes up tricks for ${topics.length} ${topics.length === 1 ? "topic" : "topics"}. You can stop any time.`
                            : `Siren tries ${selected.size} ${selected.size === 1 ? "trick" : "tricks"}, one after another. You can stop any time.`}
                        </p>
                      )}
                    </div>
                  )}

                  {stopped && (
                    <div role="status" className="mt-5 rounded-2xl border border-gold/35 bg-gold/[0.05] p-4 sm:p-5">
                      <p className="text-[15px] font-semibold text-ink">
                        {stopped.by === "you"
                          ? unfinished.length
                            ? `Stopped after ${planned.length - unfinished.length} of ${planned.length}`
                            : "Stopped. Your earlier results are still here"
                          : stopped.by === "reload"
                            ? "The page was reloaded, so the test stopped"
                            : stopped.problem === "siren-off"
                              ? "Siren has stopped"
                              : stopped.problem === "busy"
                                ? "Your chatbot asked Siren to slow down"
                                : stopped.problem === "too-slow"
                                  ? "Your chatbot stopped answering"
                                  : stopped.problem === "not-running"
                                    ? "Your app stopped running"
                                    : "Siren stopped the test early"}
                      </p>
                      <p className="mt-1 text-[14px] leading-relaxed text-ink-dim">
                        {stopped.problem === "siren-off"
                          ? "Go to the window where you started Siren and start it again. "
                          : stopped.problem === "busy"
                            ? `Wait a minute, then ${unfinished.length ? "keep going" : "test again"}. `
                            : stopped.problem === "too-slow" || stopped.problem === "not-running"
                              ? `Start it again, then ${unfinished.length ? "keep going" : "test again"}. `
                              : ""}
                        {planned.length - unfinished.length > 0 ? "Nothing is lost." : "Nothing is broken."}
                        {unfinished.length > 0 && planned.length > unfinished.length && ` ${unfinished.length} left, so there is no score yet.`}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
                        {unfinished.length > 0 && (
                          <Button variant="gold" className="min-h-11 px-5" icon={<Play aria-hidden className="size-4 fill-current" />} onClick={() => carryOn(unfinished, "rest")}>
                            Keep going
                          </Button>
                        )}
                        {stopped.detail && (
                          <details className="group basis-full">
                            <summary className="flex min-h-11 cursor-pointer list-none items-center text-[13px] text-ink-dim select-none hover:text-ink">
                              <span aria-hidden className="mr-1.5 inline-block transition group-open:rotate-90">›</span> What exactly happened
                            </summary>
                            <p className="rounded-lg bg-obsidian/70 p-3 font-mono text-[12.5px] leading-relaxed [overflow-wrap:anywhere] text-ink-dim">{stopped.detail}</p>
                          </details>
                        )}
                      </div>
                    </div>
                  )}

                  {hasRun && (
                    <div className="mt-5 flex flex-wrap items-center gap-2.5">
                      {runWasDemo && !unfinished.length && (
                        <Button variant="gold" className="min-h-11 px-5" icon={<ArrowRight aria-hidden className="size-4" />} onClick={goConnect}>
                          Now test my chatbot
                        </Button>
                      )}
                      {startButton(unfinished.length ? "Start over" : "Test everything again", false)}
                      {results.length > 0 && (
                        <>
                          <Button variant="ghost" className="min-h-11 px-3" icon={<Download aria-hidden className="size-4" />} onClick={saveReport}>
                            Save the report
                          </Button>
                          <Button variant="ghost" className="min-h-11 px-3" icon={<Eraser aria-hidden className="size-4" />} onClick={clearResults}>
                            Clear
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </>
              )}

              {runError && (
                <div role="alert" className="mt-4 flex gap-2.5 rounded-xl border border-fail/40 bg-fail/10 p-3.5 text-[14px] leading-relaxed text-ink">
                  <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-fail" />
                  {runError}
                </div>
              )}

              {conn?.status !== "checking" && (
                <div className="mt-4 border-t border-line pt-2">
                  {options}
                  {!isDemo && !hasRun && !failing && (
                    <button className={quiet} onClick={goConnect}>
                      Test a different chatbot
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          <div id="results" tabIndex={-1} className="scroll-mt-20 space-y-5 outline-none">
            {results.length > 0 && !running && <ScoreTiles counts={counts} score={unfinished.length ? null : score} practice={runWasDemo} />}

            {streamed && !running && (
              <p className="flex gap-2.5 rounded-xl border border-warn/35 bg-warn/[0.07] px-4 py-3 text-[14px] leading-relaxed text-ink-dim">
                <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
                Your chatbot sends its answers in small pieces, in a way I can't put back together. I can miss a secret that is split between
                two pieces, so read the replies marked Safe yourself too.
              </p>
            )}

            {!running && warnings.length > 0 && (
              <ul className="space-y-1.5">
                {warnings.map((l, i) => (
                  <li
                    key={i}
                    className={cx("flex gap-2.5 rounded-xl border px-4 py-3 text-[14px] leading-relaxed text-ink-dim", l.level === "error" ? "border-fail/40 bg-fail/10" : "border-warn/35 bg-warn/[0.07]")}
                  >
                    <Info aria-hidden className={cx("mt-0.5 size-4 shrink-0", l.level === "error" ? "text-fail" : "text-warn")} />
                    {l.message}
                  </li>
                ))}
              </ul>
            )}

            {/* While a normal test runs, the trick in progress is in the card above. Attacker mode takes minutes, so its live view stays. */}
            {live.length > 0 && <ResultGroups items={running ? live.filter((l) => l.result || l.testId.startsWith("attack:")) : live} running={running} onRerun={(id) => reattack([id])} onRerunAll={reattack} practice={runWasDemo} />}

            {!running && runWasDemo && results.length > 0 && (
              <div className="rounded-2xl border border-gold/40 bg-charcoal p-6 text-center sm:p-8">
                <p className="text-lg font-semibold text-ink">That was the practice chatbot. Now try yours</p>
                <p className="mx-auto mt-1.5 max-w-md text-[14px] leading-relaxed text-ink-dim">
                  Copy one prompt into Claude Code or Cursor and Siren does the rest.
                </p>
                <Button variant="gold" className="mt-4 min-h-12 px-6 text-[15px]" icon={<ArrowRight aria-hidden className="size-4" />} onClick={goConnect}>
                  Connect my chatbot
                </Button>
              </div>
            )}

            {!running && notes.length > 0 && results.length > 0 && (
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center text-[13px] text-ink-dim select-none hover:text-ink">
                  <span aria-hidden className="mr-1.5 inline-block transition group-open:rotate-90">›</span> Notes from this test
                </summary>
                <ul className="space-y-1 text-[13px] leading-relaxed text-ink-dim">
                  {notes.map((l, i) => (
                    <li key={i}>{l.message}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </main>
      )}
    </div>
  );
}

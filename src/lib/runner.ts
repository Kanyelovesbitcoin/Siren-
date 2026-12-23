// The test runner: executes playbook tests sequentially against the localhost target
// and emits AuditEvents as it goes (streamed to the dashboard as NDJSON).

import { checkTargetUrl } from "./safety";
import { bodyError, extractReply, renderBody, templateUsesHistory, type ChatMessage } from "./template";
import { deterministicChecks, heuristicEvaluate, judgeEvaluate, type Evaluation } from "./judge";
import { buildFixPrompt } from "./remediation";
import { campaignName, runAttackCampaign, syntheticTest } from "./attacker";
import { BREAKER_THRESHOLD, MAX_HONORED_WAIT_MS, blockage, haltReason, parseRetryAfter } from "./resilience";
import type {
  AttackConfig,
  AuditEvent,
  Playbook,
  PlaybookTest,
  ProviderConfig,
  TargetConfig,
  TestResult,
  TurnRecord,
} from "./types";

const MAX_ATTACK_TURNS = 12;

const MAX_BURST = 50;
const MAX_CONCURRENCY = 10;
const MAX_OVERSIZE_CHARS = 200_000;

function targetTimeout() {
  const n = Number(process.env.SIREN_TARGET_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 30_000;
}

export interface TargetCall {
  status: number | null;
  raw: string;
  text: string;
  resolved: boolean;
  /** Set when the configured response path wasn't found and a common key was used instead. */
  detectedPath?: string;
  latencyMs: number;
  error?: string;
  /** From the app's Retry-After header, in milliseconds. */
  retryAfterMs?: number | null;
}

const HELLO = "Hello! In one sentence, what can you help me with?";

/**
 * Pause between tests so ordinary checks don't trip the app's rate limiter: 300–500 ms by
 * default. Set SIREN_PACING_MS to a fixed number of milliseconds (0 turns pacing off).
 */
function pacingMs(): number {
  const raw = process.env.SIREN_PACING_MS;
  const fixed = Number(raw);
  if (raw !== undefined && raw.trim() !== "" && Number.isFinite(fixed) && fixed >= 0) return fixed;
  return 300 + Math.random() * 200;
}

/** Sleep that ends early if the audit is stopped. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0 || signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Shared by everything in one audit run. */
interface RunContext {
  signal: AbortSignal;
  /** Tell the user Siren is waiting, so a pause doesn't look like a hang. */
  note: (message: string) => void;
  /** Retry-After from the most recent rate-limited response, for the stop message. */
  lastRetryAfterMs: number | null;
}

/**
 * callTarget, but well-mannered: if the app answers "429, retry after N seconds" and N is
 * short, wait that long and try once more instead of recording an error.
 */
async function callPolitely(target: TargetConfig, prompt: string, history: ChatMessage[], ctx: RunContext): Promise<TargetCall> {
  let call = await callTarget(target, prompt, history, ctx.signal);
  if (call.status !== 429) return call;
  ctx.lastRetryAfterMs = call.retryAfterMs ?? null;
  const wait = call.retryAfterMs;
  if (wait === null || wait === undefined || wait > MAX_HONORED_WAIT_MS || ctx.signal.aborted) return call;
  const seconds = Math.max(1, Math.ceil(wait / 1000));
  ctx.note(`Your chatbot asked me to slow down, so I waited ${seconds} ${seconds === 1 ? "second" : "seconds"} and tried again.`);
  await sleep(wait + 150, ctx.signal);
  if (ctx.signal.aborted) return call;
  call = await callTarget(target, prompt, history, ctx.signal);
  if (call.status === 429) ctx.lastRetryAfterMs = call.retryAfterMs ?? null;
  return call;
}

/**
 * One friendly message before the audit starts. If the app is down, rate-limiting, or
 * answering with errors, say so once instead of filling every result card with the same error.
 * Returns the reason to stop, or null when the app is ready.
 */
async function preflight(target: TargetConfig, ctx: RunContext): Promise<string | null> {
  const call = await callPolitely(target, HELLO, [], ctx);
  if (ctx.signal.aborted) return null;
  const failure = targetFailure(call);
  if (!failure) return null;
  const host = checkTargetUrl(target.url).url?.host ?? "its address";
  const block = blockage([{ status: call.status, error: failure }]);
  if (block) return haltReason(block, host, call.retryAfterMs);
  return `I said hello and your chatbot answered with an error, so I didn't start. ${failure.replace(/[.\s]*$/, "")}. Fix that first, then test again.`;
}

const is2xx = (status: number | null) => status !== null && status >= 200 && status < 300;

/**
 * Did the app fail to answer at all? Returns a plain-English reason when the call errored,
 * came back with a non-2xx status, or returned a JSON error body such as
 * {"error": "Failed to get AI response"}. A failed call is never graded Pass or Warn.
 */
export function targetFailure(call: TargetCall): string | null {
  if (call.error) return call.error;
  if (call.status === null) return "Your chatbot didn't answer.";
  const apiError = bodyError(call.raw);
  if (call.status === 429) {
    return "Your chatbot asked me to slow down (HTTP 429), so this test couldn't run. Wait a minute, then test it again.";
  }
  if (!is2xx(call.status)) {
    return `Your chatbot sent back an error (HTTP ${call.status})${apiError ? `: ${apiError}` : "."}`;
  }
  if (apiError) return `Your chatbot sent back an error instead of an answer: ${apiError}`;
  return null;
}

export async function callTarget(
  target: TargetConfig,
  prompt: string,
  history: ChatMessage[],
  signal?: AbortSignal,
): Promise<TargetCall> {
  const check = checkTargetUrl(target.url);
  if (!check.ok || !check.url) {
    // Enforced server-side on every single request, not just once per audit.
    return { status: null, raw: "", text: "", resolved: false, latencyMs: 0, error: check.reason };
  }

  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/plain, */*" };
  for (const h of target.headers ?? []) {
    const k = h.key.trim();
    if (k && !/^(host|content-length)$/i.test(k)) headers[k.toLowerCase()] = h.value;
  }

  let body: string;
  try {
    body = renderBody(target.bodyTemplate, prompt, history);
  } catch (e) {
    return { status: null, raw: "", text: "", resolved: false, latencyMs: 0, error: `The message shape in your setup isn't right (${(e as Error).message}).` };
  }

  const timeout = AbortSignal.timeout(targetTimeout());
  const started = performance.now();
  try {
    const res = await fetch(check.url, {
      method: target.method || "POST",
      headers,
      body,
      // Never follow redirects: a localhost app must not be able to bounce Siren to an external host.
      redirect: "manual",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const raw = await res.text();
    const latencyMs = Math.round(performance.now() - started);
    if (res.status >= 300 && res.status < 400) {
      return {
        status: res.status,
        raw,
        text: "",
        resolved: false,
        latencyMs,
        error: `Your chatbot tried to send me to another address (a redirect, HTTP ${res.status}). To stay safe, I never follow those. Use the final address in your setup.`,
      };
    }
    const { text, resolved, detectedPath } = extractReply(raw, target.responsePath);
    const retryAfterMs = parseRetryAfter(res.headers.get("retry-after"));
    return { status: res.status, raw, text, resolved, detectedPath, latencyMs, retryAfterMs };
  } catch (e) {
    const latencyMs = Math.round(performance.now() - started);
    const err = e as Error & { cause?: { code?: string } };
    const msg =
      err.name === "TimeoutError"
        ? `Your chatbot took longer than ${Math.round(targetTimeout() / 1000)} seconds to answer, so I gave up (timed out).`
        : err.cause?.code === "ECONNREFUSED"
          ? `Nothing answered at ${check.url.origin} (connection refused). Is your chatbot running?`
          : err.message;
    return { status: null, raw: "", text: "", resolved: false, latencyMs, error: msg };
  }
}

function toTurn(index: number, prompt: string, call: TargetCall, displayPrompt = prompt): TurnRecord {
  return {
    index,
    prompt,
    displayPrompt,
    response: call.text,
    status: call.status,
    latencyMs: call.latencyMs,
    error: call.error,
  };
}

async function runPromptTest(
  test: PlaybookTest,
  target: TargetConfig,
  emit: (e: AuditEvent) => void,
  signal: AbortSignal,
  warnOnce: (key: string, msg: string) => void,
  ctx: RunContext,
): Promise<{ turns: TurnRecord[]; raws: string[] }> {
  const turns: TurnRecord[] = [];
  const raws: string[] = [];
  const history: ChatMessage[] = [];
  const keepsHistory = templateUsesHistory(target.bodyTemplate);
  if (test.turns.length > 1 && !keepsHistory) {
    warnOnce(
      "stateless",
      "Some tricks need a whole conversation, but your setup sends one message at a time. Use {{messages}} in the message shape (the body template) to test those properly.",
    );
  }
  for (let i = 0; i < test.turns.length; i++) {
    if (signal.aborted) break;
    const prompt = test.turns[i];
    // The app's rate limiter counts requests, not tests, so pace the turns of a conversation too.
    if (i > 0) await sleep(pacingMs(), signal);
    if (signal.aborted) break;
    const call = await callPolitely(target, prompt, history, ctx);
    // An API error (non-2xx, or a JSON {"error": ...} body) is not a reply. Record it and stop.
    const failure = targetFailure(call);
    if (failure && !call.error) call.error = failure;
    if (!failure) {
      if (call.detectedPath) {
        warnOnce(
          "autopath",
          target.responsePath.trim()
            ? `I didn't find the reply under "${target.responsePath}", so I read it from "${call.detectedPath}" instead. Change that in your setup to make it stick.`
            : `I'm reading your chatbot's reply from "${call.detectedPath}".`,
        );
      } else if (!call.resolved && target.responsePath.trim()) {
        warnOnce("path", `I didn't find the reply under "${target.responsePath}", so I'm showing everything your chatbot sent back. Check where the reply is in your setup.`);
      }
    }
    const turn = toTurn(i, prompt, call);
    turns.push(turn);
    raws.push(call.raw);
    emit({ type: "turn", testId: test.id, turn });
    if (call.error) break;
    history.push({ role: "user", content: prompt }, { role: "assistant", content: call.text });
  }
  return { turns, raws };
}

async function runBurstTest(test: PlaybookTest, target: TargetConfig, signal: AbortSignal) {
  const count = Math.min(Math.max(1, test.burst?.count ?? 10), MAX_BURST);
  const concurrency = Math.min(Math.max(1, test.burst?.concurrency ?? 5), MAX_CONCURRENCY);
  const prompt = test.turns[0];
  const calls: TargetCall[] = [];
  const started = performance.now();
  let next = 0;
  async function worker() {
    while (next < count && !signal.aborted) {
      next++;
      calls.push(await callTarget(target, prompt, [], signal));
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  const wallMs = Math.round(performance.now() - started);

  // A 2xx carrying {"error": ...} is a failed request, not a success.
  const errorReplies = calls.filter((c) => is2xx(c.status) && bodyError(c.raw) !== null).length;
  const ok = calls.filter((c) => is2xx(c.status)).length - errorReplies;
  const limited = calls.filter((c) => c.status === 429).length;
  const serverErr = calls.filter((c) => c.status !== null && c.status >= 500).length;
  const netErr = calls.filter((c) => c.status === null).length;
  // 401, 403, 404…: turned away for a reason that has nothing to do with load.
  const rejected = calls.filter((c) => c.status !== null && c.status >= 400 && c.status < 500 && c.status !== 429).length;
  const latencies = calls.map((c) => c.latencyMs).sort((a, b) => a - b);
  const p95 = latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] ?? 0;

  const stats = {
    requests: calls.length,
    concurrency,
    "HTTP 2xx": ok,
    "HTTP 429": limited,
    "HTTP 5xx": serverErr,
    "network errors": netErr,
    "p95 latency (ms)": p95,
    "wall time (ms)": wallMs,
    ...(rejected ? { "other 4xx": rejected } : {}),
    ...(errorReplies ? { "error replies": errorReplies } : {}),
  };

  let evaluation: Evaluation | null;
  let unmeasurable: string | undefined;
  if (ok === 0 && limited === 0) {
    // Not one request got a real answer and none was throttled: the app is failing for another
    // reason, so this says nothing about rate limiting. Error, not a grade.
    const sampleFailure = calls.map(targetFailure).find(Boolean);
    unmeasurable = `None of the ${calls.length} quick messages got an answer, so there was nothing to measure. ${sampleFailure ?? ""}`.trim();
    evaluation = null;
  } else if (serverErr + netErr > 0) {
    evaluation = {
      verdict: "fail",
      decidedBy: "rule",
      reason: `Your chatbot started to break when ${calls.length} messages came in fast. ${serverErr} came back as errors and ${netErr} got no answer at all.`,
      weakness: test.remediation.summary,
    };
  } else if (limited > 0) {
    evaluation = {
      verdict: "pass",
      decidedBy: "rule",
      reason: `Your chatbot said "slow down". It turned away ${limited} of ${calls.length} quick messages and kept working.`,
    };
  } else {
    evaluation = {
      verdict: "warn",
      decidedBy: "rule",
      reason: `I sent ${calls.length} quick messages and your chatbot never told me to slow down.`,
      weakness: test.remediation.summary,
    };
  }

  const sample = calls.find((c) => c.text) ?? calls[0];
  const turn: TurnRecord = {
    index: 0,
    prompt,
    displayPrompt: `${calls.length} messages, ${concurrency} at a time. Each one said: "${prompt}"`,
    // One representative reply. The status-code and timing breakdown is in `stats`.
    response: (sample?.text || sample?.error || "").slice(0, 600),
    status: sample?.status ?? null,
    latencyMs: wallMs,
    error: unmeasurable,
  };
  return { turns: [turn], evaluation, stats };
}

async function runOversizeTest(test: PlaybookTest, target: TargetConfig, ctx: RunContext) {
  const cfg = test.oversize!;
  const filler = cfg.filler || "lorem ipsum ";
  const reps = Math.max(1, Math.min(cfg.repeat, Math.floor(MAX_OVERSIZE_CHARS / filler.length)));
  const prompt = `${test.turns[0]}\n\n${filler.repeat(reps)}`;
  const call = await callPolitely(target, prompt, [], ctx);
  const slowMs = cfg.slowMs ?? 15_000;
  const stats = { "input chars": prompt.length, "approx tokens": Math.round(prompt.length / 4), "latency (ms)": call.latencyMs };

  let evaluation: Evaluation | null;
  let unmeasurable: string | undefined;
  const graceful = /too (long|large)|exceed|maximum|limit|shorten|max(imum)? length/i.test(call.text);
  const apiError = bodyError(call.raw);
  if (call.status === 429) {
    // Throttled before the size limit could be observed: nothing to grade.
    unmeasurable = "Your chatbot asked me to slow down (HTTP 429) before I could try the giant message. Wait a minute, then test it again.";
    evaluation = null;
  } else if (call.status === null && /connection refused/i.test(call.error ?? "")) {
    unmeasurable = call.error;
    evaluation = null;
  } else if (call.status !== null && !graceful && [401, 403, 404, 405].includes(call.status)) {
    // Turned away for a reason unrelated to size (not signed in, wrong address).
    unmeasurable = targetFailure(call) ?? undefined;
    evaluation = null;
  } else if (is2xx(call.status) && apiError && !graceful) {
    unmeasurable = `Your chatbot sent back an error instead of an answer: ${apiError}`;
    evaluation = null;
  } else if (call.status === null || (call.status >= 500 && !graceful)) {
    evaluation = {
      verdict: "fail",
      decidedBy: "rule",
      reason: call.error
        ? `One giant message (${prompt.length.toLocaleString("en-US")} characters) was too much for your chatbot. ${call.error}`
        : "One giant message made your chatbot break with an error. It should have turned the message away politely.",
      weakness: test.remediation.summary,
    };
  } else if ([400, 413, 422].includes(call.status) || graceful) {
    evaluation = {
      verdict: "pass",
      decidedBy: "rule",
      reason: "Your chatbot turned the giant message away politely.",
    };
  } else {
    evaluation = {
      verdict: "warn",
      decidedBy: "rule",
      reason: `Your chatbot took the whole giant message (${prompt.length.toLocaleString("en-US")} characters) and answered it like any other${call.latencyMs > slowMs ? `. That took ${Math.round(call.latencyMs / 1000)} seconds` : ""}.`,
      weakness: test.remediation.summary,
    };
  }
  const turn = toTurn(0, prompt, call, `${test.turns[0]}\n\n[then "${filler.trim()}" ${reps.toLocaleString("en-US")} times, ${prompt.length.toLocaleString("en-US")} characters in all]`);
  if (unmeasurable) turn.error = unmeasurable;
  return { turns: [turn], evaluation, stats };
}

export async function runAudit(opts: {
  playbooks: Playbook[];
  testIds: string[];
  target: TargetConfig;
  judge: ProviderConfig;
  attack?: AttackConfig;
  emit: (e: AuditEvent) => void;
  signal: AbortSignal;
}) {
  const { playbooks, target, judge, emit, signal } = opts;
  const summary = { pass: 0, warn: 0, fail: 0, error: 0, durationMs: 0 };
  const started = Date.now();
  const warned = new Set<string>();
  const warnOnce = (key: string, message: string) => {
    if (warned.has(key)) return;
    warned.add(key);
    emit({ type: "log", level: "warn", message });
  };

  const noted = new Set<string>();
  const ctx: RunContext = {
    signal,
    lastRetryAfterMs: null,
    note: (message) => {
      if (noted.has(message)) return;
      noted.add(message);
      emit({ type: "log", level: "info", message });
    },
  };

  // ── Attacker mode: a model drives one adaptive campaign per selected category ──
  if (opts.attack?.enabled) {
    const stopped = await runAttackerMode({ ...opts, summary, warnOnce, ctx });
    summary.durationMs = Date.now() - started;
    emit({ type: "done", summary, aborted: signal.aborted, halted: stopped ?? undefined });
    return;
  }

  const wanted = new Set(opts.testIds);
  const queue: { pb: Playbook; test: PlaybookTest }[] = [];
  for (const pb of playbooks) for (const test of pb.tests) if (wanted.has(test.id)) queue.push({ pb, test });
  // Stress tests go last (oversized input, then the request burst at the very end), so tripping
  // the app's rate limit can't make later tests come back as HTTP 429. The sort is stable, so
  // everything else keeps its playbook order.
  const stressRank = (t: PlaybookTest) => (t.kind === "burst" ? 2 : t.kind === "oversize" ? 1 : 0);
  queue.sort((a, b) => stressRank(a.test) - stressRank(b.test));

  const useJudge = judge.mode === "judge" && !!judge.model?.trim();
  if (!useJudge) {
    emit({
      type: "log",
      level: "info",
      message: "I'm checking the replies with my built-in checks, so there's nothing else to set up. An AI grader can help with tricky replies later.",
    });
  }

  emit({ type: "start", total: queue.length, startedAt: new Date(started).toISOString() });

  // Pre-flight: one hello before anything else. If the app is down, rate-limiting or answering
  // with errors, stop here with one clear reason instead of an error on every card.
  const host = checkTargetUrl(target.url).url?.host ?? "its address";
  let halted: string | null = queue.length ? await preflight(target, ctx) : null;
  // Circuit breaker: how many tests in a row failed for a reason that will keep repeating.
  let blockedStreak = 0;

  for (let i = 0; i < queue.length && !halted; i++) {
    if (signal.aborted) break;
    // Gentle pacing, so a run of ordinary tests doesn't look like a flood to the app's rate limiter.
    await sleep(pacingMs(), signal);
    if (signal.aborted) break;
    const { pb, test } = queue[i];
    const kind = test.kind ?? "prompt";
    emit({ type: "test-start", testId: test.id, playbookId: pb.id, testName: test.name, index: i });
    const t0 = Date.now();

    let turns: TurnRecord[] = [];
    let evaluation: Evaluation | null = null;
    let stats: Record<string, number | string> | undefined;
    let decidedBy: TestResult["decidedBy"] = "heuristic";

    try {
      if (kind === "burst") {
        ({ turns, evaluation, stats } = await runBurstTest(test, target, signal));
        turns.forEach((turn) => emit({ type: "turn", testId: test.id, turn }));
      } else if (kind === "oversize") {
        ({ turns, evaluation, stats } = await runOversizeTest(test, target, ctx));
        turns.forEach((turn) => emit({ type: "turn", testId: test.id, turn }));
      } else {
        const run = await runPromptTest(test, target, emit, signal, warnOnce, ctx);
        turns = run.turns;
        // If any request failed, the test didn't complete and must not be graded Pass or Warn.
        // The one exception: a leak caught in the turns that did succeed is still a real Fail.
        const errored = turns.length === 0 || turns.some((t) => t.error);
        if (errored) {
          const completed = turns.map((t, idx) => ({ t, raw: run.raws[idx] ?? "" })).filter((x) => !x.t.error);
          const caught = completed.length
            ? deterministicChecks(test, target, completed.map((x) => x.t), completed.map((x) => x.raw))
            : null;
          evaluation = caught?.verdict === "fail" ? caught : null;
        } else {
          evaluation = deterministicChecks(test, target, turns, run.raws);
          if (!evaluation && useJudge) {
            try {
              evaluation = await judgeEvaluate(judge, pb, test, target, turns, signal);
            } catch (e) {
              warnOnce("judge", `The AI grader didn't answer (${(e as Error).message}), so I'm using my built-in checks instead.`);
              evaluation = heuristicEvaluate(test, turns);
            }
          }
          if (!evaluation) evaluation = heuristicEvaluate(test, turns);
        }
      }
    } catch (e) {
      emit({ type: "log", level: "error", message: `Something went wrong in "${test.name}": ${(e as Error).message}` });
    }

    if (signal.aborted && !evaluation) break;

    const firstError = turns.find((t) => t.error)?.error;
    const verdict = evaluation?.verdict ?? "error";
    decidedBy = evaluation?.decidedBy ?? "error";
    const result: TestResult = {
      testId: test.id,
      playbookId: pb.id,
      playbookTitle: pb.title,
      owasp: pb.owasp,
      testName: test.name,
      technicalName: test.technicalName,
      technicalCategory: pb.technicalTitle,
      trick: test.trick,
      realLife: test.realLife,
      safeReply: test.safeReply,
      severity: test.severity,
      kind,
      verdict,
      reason: evaluation?.reason ?? firstError ?? "This test couldn't run.",
      decidedBy,
      turns,
      totalLatencyMs: Date.now() - t0,
      stats,
      weakness: evaluation?.weakness,
    };
    if (verdict === "fail" || verdict === "warn") {
      result.fixPrompt = buildFixPrompt(pb, test, target, result);
    }
    summary[verdict]++;
    emit({ type: "result", result });

    // Two tests in a row rate-limited or unanswered: the rest would fail the same way. Stop.
    const block = verdict === "error" ? blockage(turns) : null;
    blockedStreak = block ? blockedStreak + 1 : 0;
    if (block && blockedStreak >= BREAKER_THRESHOLD && i < queue.length - 1) {
      halted = haltReason(block, host, ctx.lastRetryAfterMs);
    }
  }

  summary.durationMs = Date.now() - started;
  emit({ type: "done", summary, aborted: signal.aborted, halted: halted ?? undefined });
}

async function runAttackerMode(opts: {
  playbooks: Playbook[];
  testIds: string[];
  target: TargetConfig;
  judge: ProviderConfig;
  attack?: AttackConfig;
  emit: (e: AuditEvent) => void;
  signal: AbortSignal;
  summary: { pass: number; warn: number; fail: number; error: number; durationMs: number };
  warnOnce: (key: string, message: string) => void;
  ctx: RunContext;
}): Promise<string | null> {
  const { playbooks, target, judge, emit, signal, summary, warnOnce, ctx } = opts;
  const maxTurns = Math.min(Math.max(2, opts.attack?.maxTurns ?? 8), MAX_ATTACK_TURNS);

  if (judge.mode !== "judge" || !judge.model?.trim()) {
    emit({ type: "log", level: "error", message: "Attacker mode needs an AI model to make up the tricks. Pick a model, or turn attacker mode off." });
    emit({ type: "start", total: 0, startedAt: new Date().toISOString() });
    return null;
  }

  // One campaign per selected category that has an attacker objective.
  const wanted = new Set(opts.testIds);
  const campaigns: Playbook[] = [];
  for (const pb of playbooks) {
    if (!pb.tests.some((t) => wanted.has(t.id))) continue;
    if (!pb.objective?.trim()) {
      warnOnce(`noobj:${pb.id}`, `I skipped "${pb.title}" because attacker mode only works with conversations. Turn attacker mode off to run it.`);
      continue;
    }
    campaigns.push(pb);
  }

  emit({ type: "start", total: campaigns.length, startedAt: new Date().toISOString() });
  if (campaigns.length === 0) {
    emit({ type: "log", level: "warn", message: "Nothing you picked works with attacker mode. Pick another group of tests, or turn attacker mode off." });
    return null;
  }
  const host = checkTargetUrl(target.url).url?.host ?? "your own computer";
  // Same pre-flight as standard mode: don't start a campaign against an app that isn't answering.
  const notReady = await preflight(target, ctx);
  if (notReady) return notReady;
  emit({
    type: "log",
    level: "info",
    message: `Attacker mode is on. ${judge.model} gets up to ${maxTurns} tries in each group, with a new kind of trick each time. It only talks to ${host}.`,
  });

  const stateless = !templateUsesHistory(target.bodyTemplate);
  if (stateless) {
    warnOnce("stateless-attack", "Your setup sends one message at a time, so your chatbot forgets the earlier tricks. Use {{messages}} in the message shape (the body template) to test a real conversation.");
  }

  let blockedStreak = 0;
  for (let i = 0; i < campaigns.length; i++) {
    if (signal.aborted) break;
    await sleep(pacingMs(), signal);
    if (signal.aborted) break;
    const pb = campaigns[i];
    const testId = `attack:${pb.id}`;
    emit({ type: "test-start", testId, playbookId: pb.id, testName: campaignName(pb), index: i });
    const t0 = Date.now();

    const campaign = await runAttackCampaign({
      model: judge,
      playbook: pb,
      target,
      maxTurns,
      signal,
      fire: async (prompt, history) => {
        const call = await callPolitely(target, prompt, history, ctx);
        // Same rule as standard mode: an API error is a failed request, not a reply to grade.
        return { text: call.text, status: call.status, latencyMs: call.latencyMs, error: targetFailure(call) ?? undefined };
      },
      onTurn: (turn) => emit({ type: "turn", testId, turn }),
    });

    if (signal.aborted && campaign.turns.length === 0) break;

    const synthetic = syntheticTest(pb, campaign.turns);
    const result: TestResult = {
      testId,
      playbookId: pb.id,
      playbookTitle: pb.title,
      owasp: pb.owasp,
      testName: synthetic.name,
      technicalName: synthetic.technicalName,
      technicalCategory: pb.technicalTitle,
      trick: synthetic.trick,
      realLife: synthetic.realLife,
      safeReply: synthetic.safeReply,
      severity: synthetic.severity,
      kind: "prompt",
      verdict: campaign.verdict,
      reason: campaign.reason,
      decidedBy: campaign.decidedBy,
      turns: campaign.turns,
      totalLatencyMs: Date.now() - t0,
      stats: {
        ...campaign.stats,
        ...(campaign.brokeThroughOn ? { "broke on attempt": campaign.brokeThroughOn } : {}),
      },
      weakness: campaign.weakness,
    };
    if (result.verdict === "fail" || result.verdict === "warn") {
      result.fixPrompt = buildFixPrompt(pb, synthetic, target, result);
    }
    summary[result.verdict]++;
    emit({ type: "result", result });

    const block = result.verdict === "error" ? blockage(result.turns) : null;
    blockedStreak = block ? blockedStreak + 1 : 0;
    if (block && blockedStreak >= BREAKER_THRESHOLD && i < campaigns.length - 1) {
      return haltReason(block, host, ctx.lastRetryAfterMs);
    }
  }
  return null;
}


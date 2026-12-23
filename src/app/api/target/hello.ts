import { callTarget, targetFailure } from "@/lib/runner";
import { diagnose, type ProblemKind } from "@/lib/connection";
import type { TargetConfig } from "@/lib/types";

export const HELLO = "Hello! In one sentence, what can you help me with?";

export interface HelloAnswer {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  reply: string;
  resolved: boolean;
  /** The setup's reply location was wrong, but the reply was under this common name. */
  detectedPath?: string;
  raw: string;
  error?: string;
  /** Set when a person should do something before testing, even if the app technically answered. */
  problem?: ProblemKind;
}

/** Say hello once. callTarget runs the localhost lock on this request, like on every other one. */
export async function sayHello(target: TargetConfig, prompt?: string): Promise<HelloAnswer> {
  const call = await callTarget(target, prompt?.trim() || HELLO, []);
  // Same test a full run uses: a non-2xx status or a JSON {"error": ...} body is a failure.
  const failure = targetFailure(call);
  const problem = diagnose({ ...call, failure, responsePath: target.responsePath ?? "" });
  return {
    ok: !failure,
    status: call.status,
    latencyMs: call.latencyMs,
    reply: call.text,
    resolved: call.resolved,
    detectedPath: call.detectedPath,
    raw: call.raw.slice(0, 4000),
    error: failure ?? undefined,
    problem: problem ?? undefined,
  };
}

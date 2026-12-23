import { sayHello } from "../hello";
import { checkTargetUrl } from "@/lib/safety";
import { validateTemplate } from "@/lib/template";
import { json, rejectUntrusted } from "@/lib/http";
import type { TargetConfig } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One friendly hello, so you can check the address, the message format and where the reply is. */
export async function POST(request: Request) {
  const blocked = rejectUntrusted(request);
  if (blocked) return blocked;
  const { target, prompt } = (await request.json().catch(() => ({}))) as { target?: TargetConfig; prompt?: string };
  if (!target) return json({ error: "Siren didn't get the address of your chatbot." }, 400);
  const check = checkTargetUrl(target.url);
  if (!check.ok) {
    return json({ ok: false, blocked: !!check.external, problem: check.external ? "not-local" : "bad-setup", error: check.reason }, 400);
  }
  const templateError = validateTemplate(target.bodyTemplate);
  if (templateError) return json({ ok: false, problem: "bad-setup", error: templateError }, 400);
  return json(await sayHello(target, prompt));
}

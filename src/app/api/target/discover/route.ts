import { sayHello, type HelloAnswer } from "../hello";
import { COMMON_BODIES, COMMON_ROUTES } from "@/lib/connection";
import { checkTargetUrl } from "@/lib/safety";
import { validateTemplate } from "@/lib/template";
import { json, rejectUntrusted } from "@/lib/http";
import type { TargetConfig } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const squash = (s: string) => s.replace(/\s+/g, "");
/** Packing the message another way might work. No app, no login or an odd reply would stay the same. */
const worthAnotherTry = (a: HelloAnswer) => a.problem === "wrong-shape" || a.problem === "app-error";

/**
 * "I know the address": the person gives an address and nothing else. Siren says hello in the
 * usual ways until one gets a real reply, and hands back the setup that worked.
 *
 * It only ever talks to the address it was given (or, for a bare http://localhost:3000, to the
 * usual chat routes on that same app), and every hello goes through the localhost lock.
 */
export async function POST(request: Request) {
  const blocked = rejectUntrusted(request);
  if (blocked) return blocked;
  const { target } = (await request.json().catch(() => ({}))) as { target?: TargetConfig };
  if (!target) return json({ error: "Siren didn't get the address of your chatbot." }, 400);
  const check = checkTargetUrl(target.url);
  if (!check.ok || !check.url) {
    return json({ ok: false, blocked: !!check.external, problem: check.external ? "not-local" : "bad-setup", error: check.reason }, 400);
  }
  const templateError = validateTemplate(target.bodyTemplate);
  if (templateError) return json({ ok: false, problem: "bad-setup", error: templateError }, 400);

  let current: TargetConfig = target;
  let answer: HelloAnswer | null = null;

  // Only the front door was given: look for the chat behind it.
  if (check.url.pathname === "/" && !check.url.search) {
    for (const route of COMMON_ROUTES) {
      const url = new URL(route, check.url).toString();
      answer = await sayHello({ ...target, url });
      if (answer.problem === "wrong-address") continue;
      if (answer.status !== null) current = { ...target, url };
      break;
    }
  } else {
    answer = await sayHello(current);
  }

  if (answer && worthAnotherTry(answer)) {
    for (const bodyTemplate of COMMON_BODIES) {
      if (squash(bodyTemplate) === squash(current.bodyTemplate)) continue;
      const attempt = { ...current, bodyTemplate };
      const next = await sayHello(attempt);
      if (!next.problem) {
        current = attempt;
        answer = next;
        break;
      }
      // The app went away or started turning Siren away: stop asking.
      if (!worthAnotherTry(next)) break;
    }
  }

  return json({ ...answer, target: current });
}

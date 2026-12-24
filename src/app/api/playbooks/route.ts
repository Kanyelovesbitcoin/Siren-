import { loadPlaybooks, playbooksDir } from "@/lib/playbooks";
import { json, rejectUntrusted } from "@/lib/http";
import { extraHostsFromEnv } from "@/lib/safety";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const blocked = rejectUntrusted(request);
  if (blocked) return blocked;
  const { playbooks, errors } = await loadPlaybooks();
  // extraHosts: SIREN_ALLOWED_HOSTS only exists on the server, so the dashboard learns it from here.
  return json({ playbooks, errors, dir: playbooksDir(), extraHosts: extraHostsFromEnv() });
}

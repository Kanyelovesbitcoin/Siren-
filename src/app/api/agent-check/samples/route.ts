import { promises as fs } from "node:fs";
import path from "node:path";
import { json, rejectUntrusted } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Fixed list: this route only ever serves Siren's own bundled demo files.
const SAMPLES = ["agent-session.jsonl", "poisoned-skill.md", "poisoned-page.html", "clean-notes.md"];

/** "Try the sample files" in the Agent check tab. */
export async function GET(request: Request) {
  const blocked = rejectUntrusted(request);
  if (blocked) return blocked;
  const dir = path.join(process.cwd(), "examples", "agent-check");
  const files = await Promise.all(
    SAMPLES.map(async (name) => ({ name, content: await fs.readFile(path.join(dir, name), "utf8").catch(() => "") })),
  );
  return json({ files: files.filter((f) => f.content) });
}

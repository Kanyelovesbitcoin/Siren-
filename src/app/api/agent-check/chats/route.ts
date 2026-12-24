import { listChats, readChat } from "@/lib/agent-chats";
import { runAgentCheck } from "@/lib/agentcheck.mjs";
import { json, rejectUntrusted } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST with nothing: your newest Claude Code chats. POST { id }: check that one.
 * The chat itself never goes to the page, only the report does.
 */
export async function POST(request: Request) {
  const blocked = rejectUntrusted(request);
  if (blocked) return blocked;
  const body = (await request.json().catch(() => ({}))) as { id?: unknown };
  if (body.id === undefined) return json({ chats: await listChats() });
  const chat = await readChat(String(body.id));
  if (!chat.ok) return json({ error: chat.error }, 404);
  const { cards, ...report } = runAgentCheck([{ name: "Claude Code chat.jsonl", content: chat.content }]);
  return json({ report: { ...report, cards, findings: [] } });
}

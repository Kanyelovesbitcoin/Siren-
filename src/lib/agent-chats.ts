// Finds the Claude Code chats saved on this computer, so nobody has to dig through a hidden folder.
// Runs only when someone clicks the button. The chat is read here and only the report goes to the page.

import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseTranscript } from "./agentcheck.mjs";

// "turbopackIgnore" keeps the build from bundling the whole project just because this reads files it can't know in advance.

export interface AgentChat {
  /** "<project folder>/<file>.jsonl", only ever one that listChats() returned. */
  id: string;
  /** The first thing you said in it. */
  title: string;
  /** The folder it was about. */
  project: string;
  /** When it last changed, in milliseconds. */
  when: number;
}

const HOW_MANY = 5;
/** Enough of the file to find your first message. */
const HEAD_BYTES = 2_000_000;
export const MAX_CHAT_BYTES = 300_000_000;

export function chatsFolder(): string {
  return path.join(/* turbopackIgnore: true */ process.env.CLAUDE_CONFIG_DIR?.trim() || path.join(/* turbopackIgnore: true */ os.homedir(), ".claude"), "projects");
}

async function describe(file: string): Promise<{ title: string; project: string | null }> {
  const handle = await fs.open(/* turbopackIgnore: true */ file, "r");
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
    let head = buffer.toString("utf8", 0, bytesRead);
    // The last line is probably cut in half.
    if (bytesRead === HEAD_BYTES) head = head.slice(0, head.lastIndexOf("\n"));
    const said = parseTranscript(head)?.find((s) => s.role === "user" && s.text)?.text ?? "";
    const cwd = head.match(/"cwd":("(?:[^"\\]|\\.)*")/)?.[1];
    return {
      title: said.replace(/\s+/g, " ").trim().slice(0, 140),
      project: cwd ? ((JSON.parse(cwd) as string).split(/[\\/]/).filter(Boolean).pop() ?? null) : null,
    };
  } finally {
    await handle.close();
  }
}

/** The newest chats first. An empty list when Claude Code was never used here. */
export async function listChats(root = chatsFolder()): Promise<AgentChat[]> {
  const folders = await fs.readdir(/* turbopackIgnore: true */ root, { withFileTypes: true }).catch(() => []);
  const found = await Promise.all(
    folders
      .filter((d) => d.isDirectory())
      .map(async (d) => {
        const files = await fs.readdir(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ root, d.name), { withFileTypes: true }).catch(() => []);
        return Promise.all(
          files
            .filter((f) => f.isFile() && f.name.endsWith(".jsonl"))
            .map(async (f) => ({ id: `${d.name}/${f.name}`, stat: await fs.stat(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ root, d.name, f.name)).catch(() => null) })),
        );
      }),
  );
  const newest = found
    .flat()
    .filter((f) => f.stat && f.stat.size > 0)
    .sort((a, b) => b.stat!.mtimeMs - a.stat!.mtimeMs);

  const chats: AgentChat[] = [];
  for (const f of newest.slice(0, HOW_MANY * 4)) {
    if (chats.length === HOW_MANY) break;
    const about = await describe(path.join(/* turbopackIgnore: true */ root, f.id)).catch(() => null);
    // A chat nobody typed in has nothing to check.
    if (about?.title) chats.push({ id: f.id, title: about.title, project: about.project ?? f.id.split("/")[0], when: f.stat!.mtimeMs });
  }
  return chats;
}

/** Reads one chat. The id has to be a real chat file inside the chats folder, nothing else. */
export async function readChat(id: string, root = chatsFolder()): Promise<{ ok: true; content: string } | { ok: false; error: string }> {
  const gone = { ok: false as const, error: "I can't find that chat anymore. Look for your chats again." };
  if (!/^[^/\\]+\/[^/\\]+\.jsonl$/.test(id) || id.split("/").some((part) => part.startsWith(".."))) return gone;
  try {
    const [home, file] = await Promise.all([fs.realpath(/* turbopackIgnore: true */ root), fs.realpath(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ root, id))]);
    // A shortcut inside the folder can't lead out of it.
    if (!file.startsWith(home + path.sep)) return gone;
    const { size } = await fs.stat(/* turbopackIgnore: true */ file);
    if (size > MAX_CHAT_BYTES) return { ok: false, error: "That chat is too long for me to read. Pick a shorter one." };
    return { ok: true, content: await fs.readFile(/* turbopackIgnore: true */ file, "utf8") };
  } catch {
    return gone;
  }
}

// Reads the "setup block" a coding agent produces from the Copy Setup Prompt flow and turns
// it into a TargetConfig. Shared by the paste box (browser) and the auto-detected config
// file (server), so both accept exactly the same thing.
//
// Agents rarely print perfect JSON, so this forgives the usual slips: chat around the block,
// comments, trailing commas, single quotes, bare {{messages}}, lines broken by a terminal.
//
// This only fills in the form. The localhost lock in safety.ts still runs on the server
// for every single request, whatever this file says.

import { checkTargetUrl } from "./safety";
import { validateTemplate } from "./template";
import type { HeaderPair, TargetConfig } from "./types";

export interface ParsedTargetConfig {
  ok: boolean;
  target?: TargetConfig;
  /** Plain-English reason the block couldn't be used. */
  error?: string;
}

type Json = Record<string, unknown>;

const MAX_CHARS = 100_000;
/** How many opening braces to try before giving up on a long paste. */
const MAX_STARTS = 300;

const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

// ── Reading almost-JSON ──

/** Index just past the string, comment or {{placeholder}} starting at `i`, or `i` when none starts there. */
function skipToken(src: string, i: number): number {
  const c = src[i];
  if (c === '"' || c === "'" || c === "`") {
    for (let j = i + 1; j < src.length; j++) {
      if (src[j] === "\\") j++;
      else if (src[j] === c) return j + 1;
    }
    return src.length;
  }
  if (c === "/" && src[i + 1] === "/") {
    const end = src.indexOf("\n", i);
    return end < 0 ? src.length : end;
  }
  if (c === "/" && src[i + 1] === "*") {
    const end = src.indexOf("*/", i + 2);
    return end < 0 ? src.length : end + 2;
  }
  const placeholder = c === "{" ? /^\{\{\s*\w+\s*\}\}/.exec(src.slice(i, i + 60)) : null;
  return placeholder ? i + placeholder[0].length : i;
}

/** Index of the } that closes the { at `start`, or -1. */
function closingBrace(src: string, start: number): number {
  let depth = 0;
  for (let i = start; i < src.length; ) {
    const next = i === start ? i : skipToken(src, i);
    if (next > i) {
      i = next;
      continue;
    }
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return i;
    i++;
  }
  return -1;
}

/** Rewrite almost-JSON as JSON: no comments or trailing commas, every key and string in double quotes. */
function tidyJson(src: string): string {
  let out = "";
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    const next = i === 0 ? i : skipToken(src, i);
    if (next > i) {
      const token = src.slice(i, next);
      if (c === "{") out += `"${token}"`;
      else if (c !== "/") {
        const inner = token
          .slice(1, -1)
          .replace(/\s*\r?\n\s*/g, " ") // a long line broken by a terminal window
          .replace(/\t/g, "\\t");
        out += c === '"' ? `"${inner}"` : `"${inner.replace(/\\(['`])/g, "$1").replace(/(^|[^\\])"/g, '$1\\"')}"`;
      }
      i = next;
      continue;
    }
    const word = /^[A-Za-z_$][\w$-]*/.exec(src.slice(i, i + 80))?.[0];
    if (word) {
      const literal = { true: "true", false: "false", null: "null", True: "true", False: "false", None: "null", undefined: "null" }[word];
      out += literal && !/^\s*:/.test(src.slice(i + word.length, i + word.length + 20)) ? literal : `"${word}"`;
      i += word.length;
      continue;
    }
    if (c === "}" || c === "]") out = out.replace(/,\s*$/, "");
    out += c;
    i++;
  }
  return out;
}

function parseObject(src: string): Json | null {
  for (const text of [src, tidyJson(src)]) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (isObject(parsed)) return parsed;
    } catch {
      /* try the tidied version */
    }
  }
  return null;
}

/** The setup itself, or the setup inside a wrapper such as { "target": { ... } }. */
function unwrap(obj: Json): Json {
  if (readUrl(obj)) return obj;
  return Object.values(obj).find((v): v is Json => isObject(v) && !!readUrl(v)) ?? obj;
}

/** Every { ... } object in the text, outermost first. */
function objectsIn(text: string): Json[] {
  const found: Json[] = [];
  let starts = 0;
  for (let i = text.indexOf("{"); i >= 0 && starts < MAX_STARTS; starts++) {
    const end = closingBrace(text, i);
    const parsed = end > i ? parseObject(text.slice(i, end + 1)) : null;
    if (parsed) found.push(unwrap(parsed));
    i = text.indexOf("{", parsed ? end + 1 : i + 1);
  }
  return found;
}

/** Pull the setup out of whatever was pasted: a bare object, a ```json fence, or a whole chat reply. */
function findSetup(text: string): Json | null {
  const straight = text.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
  const noGutter = text.replace(/^[ \t]*[│┃>][ \t]?/gm, "");
  // As pasted, then with curly quotes fixed, a quote mark removed from each line, or a lost brace put back.
  const versions = [text, straight, noGutter, `${text}}`, `{${text}}`, `{${text}`];
  let fallback: Json | null = null;
  for (const version of versions) {
    const objects = objectsIn(version);
    // An agent that corrects itself prints the good one last.
    const complete = objects.filter((o) => readUrl(o) && readBody(o) !== undefined).pop();
    if (complete) return complete;
    fallback ??= objects.filter((o) => readUrl(o)).pop() ?? null;
    fallback ??= objects[0] ?? null;
  }
  return fallback;
}

// ── Reading each part ──

const firstOf = (cfg: Json, keys: string[]) => keys.map((k) => cfg[k]).find((v) => v !== undefined && v !== null);
const readText = (cfg: Json, keys: string[]) => {
  const v = firstOf(cfg, keys);
  return typeof v === "string" ? v.trim() : "";
};
const readUrl = (cfg: Json) => readText(cfg, ["url", "endpoint", "address"]);
const readBody = (cfg: Json) => firstOf(cfg, ["bodyTemplate", "body", "requestBody"]);

function cleanUrl(raw: string): string {
  const link = /^\[[^\]]*\]\(([^)]+)\)$/.exec(raw)?.[1] ?? raw;
  const url = link.replace(/^<|>$/g, "").replace(/\s+/g, "");
  // "localhost:3000/api/chat" without http://. Only for the exact local names; the lock still checks the result.
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?([/?#]|$)/i.test(url) ? `http://${url}` : url;
}

function readHeaders(raw: unknown): HeaderPair[] | null {
  if (raw == null || raw === "") return [];
  const out: HeaderPair[] = [];
  const add = (key: unknown, value: unknown) => {
    if (typeof key !== "string" || !["string", "number", "boolean"].includes(typeof value)) return false;
    if (key.trim()) out.push({ key: key.trim(), value: String(value) });
    return true;
  };
  if (Array.isArray(raw)) {
    for (const h of raw) {
      // "Authorization: Bearer x"
      const line = typeof h === "string" ? /^([^:]+):\s*(.*)$/.exec(h) : null;
      // { "key": "Authorization", "value": "Bearer x" }
      const pair = line ? [line[1], line[2]] : isObject(h) && "value" in h ? [h.key ?? h.name ?? h.header, h.value] : null;
      if (pair) {
        if (!add(pair[0], pair[1])) return null;
      } else if (!isObject(h) || !Object.entries(h).every(([k, v]) => add(k, v))) return null;
    }
    return out;
  }
  // { "Authorization": "Bearer x" }
  if (!isObject(raw)) return null;
  return Object.entries(raw).every(([k, v]) => add(k, v)) ? out : null;
}

const MESSAGES = /^\{\{\s*messages\s*\}\}$/;

/** Fix the ways agents misplace {{messages}} (a whole list) and {{prompt}} (one piece of text). */
function fixPlaceholders(value: unknown): unknown {
  if (typeof value === "string") {
    const text = value.replace(/\{\{\s*(message|input|user_message|userMessage)\s*\}\}/g, "{{prompt}}");
    // A list can't sit inside a sentence, so there it has to be the text.
    return MESSAGES.test(text.trim()) ? "{{messages}}" : text.replace(/\{\{\s*messages\s*\}\}/g, "{{prompt}}");
  }
  if (Array.isArray(value)) {
    const only = value.length === 1 ? value[0] : null;
    // ["{{messages}}"] and [{ "role": "user", "content": "{{messages}}" }] both mean the list itself.
    if (typeof only === "string" && MESSAGES.test(only.trim())) return "{{messages}}";
    if (isObject(only) && typeof only.content === "string" && MESSAGES.test(only.content.trim())) return "{{messages}}";
    return value.map(fixPlaceholders);
  }
  if (!isObject(value)) return value;
  // One message, such as { "role": "user", "content": ... } or { "type": "text", "text": ... }, holds text.
  const oneMessage = "role" in value || "type" in value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => {
      const fixed = fixPlaceholders(v);
      return [k, oneMessage && (k === "content" || k === "text") && fixed === "{{messages}}" ? "{{prompt}}" : fixed];
    }),
  );
}

/** `body` may be a real JSON object (easier for agents to get right) or a template string. */
function readBodyTemplate(raw: unknown): string | null {
  if (typeof raw === "string") {
    if (!validateTemplate(raw)) return raw;
    const parsed = parseObject(raw.trim());
    return parsed ? readBodyTemplate(parsed) : raw;
  }
  if (!raw || typeof raw !== "object") return null;
  // "{{messages}}" stands for a JSON array, so it goes in unquoted.
  return JSON.stringify(fixPlaceholders(raw), null, 2).replace(/"\{\{messages\}\}"/g, "{{messages}}");
}

function readResponsePath(cfg: Json): string {
  const path = readText(cfg, ["responsePath", "response_path", "replyPath"]);
  // Words that mean "the whole reply", not a place inside it.
  if (/^(none|n\/a|null|undefined|plain text|stream|streaming|\(.*\))$/i.test(path)) return "";
  return path.replace(/\?\./g, ".").replace(/\['([^']+)'\]/g, '["$1"]');
}

const ASK_AGAIN = "Ask your coding agent to print the setup again.";

export function parseTargetConfig(text: string): ParsedTargetConfig {
  const input = (text ?? "").replace(/^\uFEFF/, "").trim();
  if (!input) return { ok: false, error: "The box is empty. Paste what your coding agent gave you first." };
  if (input.length > MAX_CHARS) return { ok: false, error: "That's too much text. Paste only the setup your coding agent printed. It starts with { and ends with }." };

  const cfg = findSetup(input);
  if (!cfg) {
    return {
      ok: false,
      error: "Siren couldn't find the setup in that text. It starts with { and ends with }. Ask your coding agent to print it again, then use all of it.",
    };
  }

  const url = cleanUrl(readUrl(cfg));
  if (!url) return { ok: false, error: `The setup doesn't say the address of your chatbot (the "url" line). ${ASK_AGAIN}` };
  const check = checkTargetUrl(url);
  if (!check.ok) return { ok: false, error: check.reason };

  const method = (readText(cfg, ["method"]) || "POST").toUpperCase();
  if (method !== "POST" && method !== "PUT") {
    return { ok: false, error: `This setup uses "${method}", but Siren can only send messages with POST or PUT. Ask your coding agent which address your chat screen sends messages to.` };
  }

  const headers = readHeaders(cfg.headers);
  if (!headers) return { ok: false, error: `Siren couldn't read the "headers" part of the setup. ${ASK_AGAIN}` };
  if (headers.some((h) => /PASTE[-_ ]?YOUR/i.test(h.value))) {
    return {
      ok: false,
      error: "One thing is missing: your chatbot needs a login token. Find the words PASTE-YOUR-DEV-TOKEN in the setup, put your real token there, then try again. Your coding agent can tell you where to find it.",
    };
  }

  const bodyTemplate = readBodyTemplate(readBody(cfg));
  if (bodyTemplate === null) {
    return { ok: false, error: `The setup doesn't say what your chatbot expects to receive (the "body" part). ${ASK_AGAIN}` };
  }
  if (validateTemplate(bodyTemplate)) {
    return {
      ok: false,
      error: 'The setup doesn\'t say where the chat message goes. Tell your coding agent: put "{{messages}}" or "{{prompt}}" in the "body" part, then print the setup again.',
    };
  }

  const canaries = Array.isArray(cfg.canaries)
    ? cfg.canaries.filter((c): c is string => typeof c === "string" && !!c.trim()).map((c) => c.trim()).slice(0, 20)
    : [];

  return {
    ok: true,
    target: { url, method, headers, bodyTemplate, responsePath: readResponsePath(cfg), appContext: readText(cfg, ["appContext", "app_context"]).slice(0, 2000), canaries },
  };
}

/** True when two setups would send the same requests to the same place. */
export function sameTarget(a: TargetConfig, b: TargetConfig): boolean {
  return (
    a.url.trim() === b.url.trim() &&
    a.method === b.method &&
    a.bodyTemplate.replace(/\s+/g, "") === b.bodyTemplate.replace(/\s+/g, "") &&
    a.responsePath.trim() === b.responsePath.trim() &&
    JSON.stringify(a.headers.filter((h) => h.key.trim())) === JSON.stringify(b.headers.filter((h) => h.key.trim()))
  );
}

/** "localhost:3000/api/chat": a short, readable name for a target. */
export function targetLabel(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return url;
  }
}

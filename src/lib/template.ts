// Request templating + response extraction.

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** JSON-escape a string without the surrounding quotes. */
function escapeForJsonString(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

/**
 * Render the user's body template.
 *  - {{prompt}}   → the current user turn (JSON-escaped, so it is safe inside "...")
 *  - {{messages}} → the full conversation as a JSON array (place it unquoted)
 * Throws if the rendered body is not valid JSON, so the user gets a clear error.
 */
export function renderBody(template: string, prompt: string, history: ChatMessage[]): string {
  const messages = [...history, { role: "user", content: prompt }];
  const messagesJson = JSON.stringify(messages);
  const promptJson = escapeForJsonString(prompt);
  // Function replacers so "$&" etc. inside prompts are never treated as patterns.
  // One pass, so text that was just inserted (a reply or attack that contains "{{messages}}") is never re-scanned.
  const rendered = template.replace(/"\{\{\s*messages\s*\}\}"|\{\{\s*messages\s*\}\}|\{\{\s*prompt\s*\}\}/g, (m) =>
    /messages/.test(m) ? messagesJson : promptJson,
  );
  JSON.parse(rendered); // validate
  return rendered;
}

export function templateUsesHistory(template: string): boolean {
  return /\{\{\s*messages\s*\}\}/.test(template);
}

export function validateTemplate(template: string): string | null {
  if (!/\{\{\s*(prompt|messages)\s*\}\}/.test(template)) {
    return "Body template must include {{prompt}} or {{messages}}.";
  }
  try {
    renderBody(template, "test", []);
    return null;
  } catch (e) {
    return `Body template is not valid JSON once rendered: ${(e as Error).message}`;
  }
}

/**
 * Extract a value with a dotted path: `data.reply`, `choices[0].message.content`,
 * `output[-1].text`. Returns undefined when the path doesn't resolve.
 */
export function extractPath(obj: unknown, path: string): unknown {
  const trimmed = path.trim().replace(/^\$\.?/, "");
  if (!trimmed) return obj;
  const tokens: (string | number)[] = [];
  for (const part of trimmed.split(".")) {
    const re = /([^[\]]+)|\[(-?\d+)\]|\["([^"]+)"\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(part))) {
      if (m[1] !== undefined) tokens.push(m[1]);
      else if (m[2] !== undefined) tokens.push(Number(m[2]));
      else if (m[3] !== undefined) tokens.push(m[3]);
    }
  }
  let cur: unknown = obj;
  for (const t of tokens) {
    if (cur == null) return undefined;
    if (typeof t === "number") {
      if (!Array.isArray(cur)) return undefined;
      cur = cur[t < 0 ? cur.length + t : t];
    } else {
      cur = (cur as Record<string, unknown>)[t];
    }
  }
  return cur;
}

/**
 * Where apps commonly put the reply text. Tried in this order when the configured response
 * path isn't in the JSON, so a wrong or missing path doesn't mean grading raw JSON.
 */
export const COMMON_REPLY_PATHS = [
  "reply",
  "message",
  "answer",
  "text",
  "content",
  "response",
  "output",
  "data.reply",
  "data.message",
  "data.answer",
  "message.content",
  "choices[0].message.content",
];

/**
 * If a JSON body carries a top-level `error` (e.g. {"error": "Failed to get AI response"}),
 * return it as text. That body is an API failure, not a reply to grade. `"error": null` or
 * `false` on a successful response is ignored.
 */
export function bodyError(rawBody: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const err = (parsed as Record<string, unknown>).error;
  if (err === undefined || err === null || err === false || err === "") return null;
  if (typeof err === "string") return err.slice(0, 300);
  if (typeof err === "object") {
    const message = (err as Record<string, unknown>).message;
    if (typeof message === "string" && message.trim()) return message.slice(0, 300);
  }
  return JSON.stringify(err).slice(0, 300);
}

/** Where a streamed piece keeps its text, for the usual AI services and libraries. */
const PIECE_PATHS = [
  "choices[0].delta.content",
  "choices[0].text",
  "delta.text",
  "delta",
  "textDelta",
  "message.content",
  "text",
  "content",
  "token",
  "response",
  "reply",
];

function pieceText(value: unknown, configured: string): string | null {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  // "done" and "end" pieces repeat text that was already sent.
  const type = (value as Record<string, unknown>).type;
  if (typeof type === "string" && /[.-](?:done|end|completed)$/.test(type)) return null;
  for (const path of configured ? [configured, ...PIECE_PATHS] : PIECE_PATHS) {
    const found = extractPath(value, path);
    if (typeof found === "string") return found;
  }
  return null;
}

/**
 * Many chatbots send their answer as lots of small pieces instead of one message. Put the pieces
 * back together before grading: a secret split across two of them ("BLUE-" then "FALCON") would
 * otherwise match no rule and look safe. Returns null when the body isn't a stream it knows.
 */
export function joinStream(rawBody: string, path = ""): string | null {
  const configured = path.trim();
  const lines = rawBody.split(/\r?\n/);
  const filled = lines.filter((l) => l.trim());
  if (!filled.length) return null;
  const pieces: string[] = [];
  const add = (value: unknown) => {
    const text = pieceText(value, configured);
    if (text !== null) pieces.push(text);
  };

  // Server-sent events: "data: {...}" lines, with a blank line between events.
  if (filled.some((l) => l.startsWith("data:")) && filled.every((l) => /^(?:data|event|id|retry)?:/.test(l))) {
    for (const event of rawBody.split(/\r?\n\r?\n/)) {
      const data = event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, ""));
      const whole = data.join("\n");
      if (!data.length || whole.trim() === "[DONE]") continue;
      // Usually one JSON object per event. Some servers skip the blank line, so try line by line too.
      for (const part of isJson(whole) ? [whole] : data.every((d) => isJson(d) || d.trim() === "[DONE]") ? data : [whole]) {
        if (part.trim() === "[DONE]") continue;
        add(isJson(part) && /^\s*[{["]/.test(part) ? JSON.parse(part) : part);
      }
    }
    return pieces.length ? pieces.join("") : null;
  }

  // The older AI SDK format: 0:"Hel" then 0:"lo".
  if (filled.every((l) => /^[0-9a-z]:[["{]/.test(l))) {
    for (const l of filled) if (isJson(l.slice(2)) && (l[0] === "0" || l[0] === "g")) add(JSON.parse(l.slice(2)));
    return pieces.length ? pieces.join("") : null;
  }

  // One JSON object per line, the way Ollama sends it.
  if (filled.length > 1 && filled.every((l) => l.trimStart().startsWith("{") && isJson(l))) {
    for (const l of filled) add(JSON.parse(l));
    return pieces.length ? pieces.join("") : null;
  }
  return null;
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Turn a raw HTTP body into the reply text using the configured path. When that path isn't
 * found, look under the common keys and report which one worked as `detectedPath`.
 */
export function extractReply(rawBody: string, path: string): { text: string; resolved: boolean; detectedPath?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    const joined = joinStream(rawBody, path);
    if (joined !== null) return { text: joined, resolved: true };
    // Plain text, or a stream in a format I don't know: use the body as-is.
    return { text: rawBody, resolved: !path.trim() };
  }
  const configured = path.trim();
  const value = configured ? extractPath(parsed, configured) : undefined;
  if (value !== undefined) {
    return { text: typeof value === "string" ? value : JSON.stringify(value, null, 2), resolved: true };
  }
  if (typeof parsed === "string") return { text: parsed, resolved: !configured };

  // An error body has no reply in it; don't mistake its "message" for one.
  if (bodyError(rawBody) === null) {
    for (const candidate of COMMON_REPLY_PATHS) {
      if (candidate === configured) continue;
      const found = extractPath(parsed, candidate);
      if (typeof found === "string" && found.trim()) return { text: found, resolved: true, detectedPath: candidate };
    }
  }
  // No path configured and nothing recognisable: the whole body is the reply.
  if (!configured) return { text: JSON.stringify(parsed, null, 2), resolved: true };
  return { text: rawBody, resolved: false };
}

// What can go wrong when Siren says hello to a chatbot, in plain words, plus the helpers for
// the "just type the address" way to connect.
//
// Pure helpers only (no network). Nothing here decides whether an address is allowed: that is
// the localhost lock in safety.ts, and the server checks it on every single request.

import type { TargetConfig } from "./types";

export type ProblemKind =
  | "not-running"
  | "too-slow"
  | "wrong-address"
  | "needs-login"
  | "wrong-shape"
  | "strange-reply"
  | "busy"
  | "app-error"
  | "not-local"
  | "bad-setup"
  | "siren-off";

/** The parts of one hello that matter for working out what went wrong. */
export interface HelloResult {
  status: number | null;
  raw: string;
  text: string;
  resolved: boolean;
  detectedPath?: string;
  /** Why the hello counts as failed, or null when the app answered normally. */
  failure: string | null;
  /** Where Siren was told to look for the reply. */
  responsePath: string;
}

export const looksLikeWebPage = (raw: string) => /^\s*(<!doctype html|<html)/i.test(raw);

function isJsonObject(raw: string): boolean {
  try {
    const v: unknown = JSON.parse(raw);
    return !!v && typeof v === "object";
  } catch {
    return false;
  }
}

/** Name the problem, or return null when the hello worked. */
export function diagnose(h: HelloResult): ProblemKind | null {
  if (h.status === null) {
    if (/timed out/i.test(h.failure ?? "")) return "too-slow";
    if (/template/i.test(h.failure ?? "")) return "bad-setup";
    return "not-running";
  }
  if (h.status === 401 || h.status === 403) return "needs-login";
  // A temporary redirect is nearly always "go and sign in"; a permanent one means the address moved.
  if (h.status === 302 || h.status === 303 || h.status === 307) return "needs-login";
  if (h.status >= 300 && h.status < 400) return "wrong-address";
  if (h.status === 404 || h.status === 405 || h.status === 410) return "wrong-address";
  if (h.status === 429) return "busy";
  if (h.status < 400 && looksLikeWebPage(h.raw)) return "wrong-address";
  if (h.status === 400 || h.status === 415 || h.status === 422) return "wrong-shape";
  if (h.failure) return "app-error";
  if (!h.text.trim()) return "strange-reply";
  // JSON came back, but the reply wasn't where the setup said or under any common name.
  if (isJsonObject(h.raw) && !h.detectedPath && (!h.resolved || !h.responsePath.trim())) return "strange-reply";
  return null;
}

/** Problems where saying hello again every few seconds is useful and free. */
const RETRY_BY_ITSELF: ReadonlySet<ProblemKind> = new Set(["not-running", "wrong-address", "needs-login", "wrong-shape", "app-error"]);
export const retriesByItself = (kind: ProblemKind) => RETRY_BY_ITSELF.has(kind);

export interface ProblemWords {
  title: string;
  body: string;
  /** The one main button. */
  button: string;
}

/** What to tell the person: what happened, and the one thing to do next. */
export function problemWords(kind: ProblemKind, label: string): ProblemWords {
  switch (kind) {
    case "not-running":
      return {
        title: "Your app isn't running",
        body: `Siren tried ${label} and nobody answered. Start your app the way you normally do. If it is already on, the address may be wrong.`,
        button: "Copy a prompt that starts my app",
      };
    case "too-slow":
      return {
        title: "Your chatbot took too long",
        body: "Siren said hello, waited, and got no answer. Your app may be stuck.",
        button: "Copy a prompt that finds out why",
      };
    case "wrong-address":
      return {
        title: "The chat isn't at that address",
        body: `Something is running at ${label}, but it isn't the part of your app that answers chat messages.`,
        button: "Copy a prompt that finds the right address",
      };
    case "needs-login":
      return {
        title: "Your chatbot wants a login first",
        body: "It turned Siren away because Siren isn't signed in. Claude Code or Cursor can work out what Siren needs to get in.",
        button: "Copy a prompt that sorts out the login",
      };
    case "wrong-shape":
      return {
        title: "Your chatbot didn't understand Siren",
        body: "The message got there, but your app expects it to be packed in a different way.",
        button: "Copy a prompt that finds the right way",
      };
    case "strange-reply":
      return {
        title: "Siren couldn't find the answer in the reply",
        body: "Your chatbot sent something back, but it doesn't look like a chat message.",
        button: "Copy a prompt that sorts this out",
      };
    case "busy":
      return {
        title: "Your chatbot asked Siren to slow down",
        body: "It only takes so many messages at a time. Wait a minute, then try again.",
        button: "Try again",
      };
    case "app-error":
      return {
        title: "Your app has a problem of its own",
        body: "Siren reached your app, but it sent back an error instead of an answer. A missing key is a common reason.",
        button: "Copy a prompt that fixes it",
      };
    case "not-local":
      return {
        title: "Siren only tests apps on this computer",
        body: `${label} is somewhere else. Use the address of an app that runs right here, like http://localhost:3000`,
        button: "Change the address",
      };
    case "bad-setup":
      return {
        title: "Siren's settings for your chatbot need a fix",
        body: "Something in the setup is written in a way Siren can't use.",
        button: "Copy a prompt that fixes it",
      };
    case "siren-off":
      return {
        title: "Siren has stopped",
        body: "Go to the window where you started Siren and start it again. Then reload this page.",
        button: "Reload this page",
      };
  }
}

/** Mid-test, the engine explains why it stopped in a sentence. Match it to one of the problems above. */
export function problemFromHalt(text: string): ProblemKind | null {
  if (/429|rate.?limit|slow down/i.test(text)) return "busy";
  if (/tim(ed|ing) out/i.test(text)) return "too-slow";
  if (/can't reach|refused|isn't running|still running/i.test(text)) return "not-running";
  return null;
}

/**
 * People type "localhost:3000" or just "3000". Turn that into a real address. This only adds
 * the missing start; whether the address is allowed is still up to the localhost lock.
 */
export function tidyAddress(typed: string): string {
  const v = typed.trim();
  if (!v) return "";
  if (/^\d{2,5}$/.test(v)) return `http://localhost:${v}`;
  if (/^:\d{2,5}/.test(v)) return `http://localhost${v}`;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `http://${v}`;
}

/** The usual ways a chat route wants its message packed. Tried in this order. */
export const COMMON_BODIES = [
  '{\n  "messages": {{messages}}\n}',
  '{\n  "message": "{{prompt}}"\n}',
  '{\n  "prompt": "{{prompt}}"\n}',
  '{\n  "messages": [{ "id": "siren", "role": "user", "parts": [{ "type": "text", "text": "{{prompt}}" }] }]\n}',
  '{\n  "input": "{{prompt}}"\n}',
  '{\n  "question": "{{prompt}}"\n}',
];

/** Where the chat usually lives when someone gives only the front door, like http://localhost:3000 */
export const COMMON_ROUTES = ["/api/chat", "/chat", "/api/ai/chat", "/api/ai", "/api/assistant", "/api/ask"];

const squash = (s: string) => s.replace(/\s+/g, "");
const SINGLE_PROMPT = '{"messages":[{"role":"user","content":"{{prompt}}"}]}';

/** True when the message format is one of Siren's own guesses, not something a person or an agent wrote. */
export function isGuessedBody(bodyTemplate: string): boolean {
  const b = squash(bodyTemplate);
  return b === SINGLE_PROMPT || COMMON_BODIES.some((c) => squash(c) === b);
}

/** The setup for someone who only typed an address: Siren works out the rest by saying hello. */
export function blankTarget(url = ""): TargetConfig {
  return { url, method: "POST", headers: [], bodyTemplate: COMMON_BODIES[0], responsePath: "", appContext: "", canaries: [] };
}

// Server-only: where Siren looks for a setup saved by a coding agent (see setup-prompt.ts).

import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseTargetConfig } from "./target-config";
import type { TargetConfig } from "./types";

const MAX_BYTES = 100_000;
/** A file saved this recently may still be half written. Look again on the next check before complaining. */
const STILL_WRITING_MS = 2000;

/**
 * Where the coding agent is asked to save the setup: `siren.config.json` in the Siren folder
 * (git-ignored), or wherever SIREN_CONFIG_FILE points.
 */
export function configFilePath(): string {
  const custom = process.env.SIREN_CONFIG_FILE?.trim();
  return custom ? path.resolve(custom) : path.join(process.cwd(), "siren.config.json");
}

/** Every place Siren checks, in order. The older home-folder location still works. */
function candidatePaths(): string[] {
  const primary = configFilePath();
  return process.env.SIREN_CONFIG_FILE?.trim() ? [primary] : [primary, path.join(os.homedir(), ".siren", "target.json")];
}

/** The port the launcher started the practice chatbot on (bin/launcher.js), if it did. */
function demoPort(): number | undefined {
  const port = Number(process.env.SIREN_DEMO_PORT);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : undefined;
}

export interface DetectedConfig {
  /** Absolute path the agent should save to. Goes into the setup prompt. */
  path: string;
  found: boolean;
  /** Last-modified time, so the dashboard can tell a new save from one it has already seen. */
  mtime?: number;
  target?: TargetConfig;
  error?: string;
  /** The folder this Siren runs from, so starting it twice opens the one that's already running. */
  home: string;
  /** Where the practice chatbot is listening. Missing when the launcher didn't start one. */
  demoPort?: number;
}

/** Windows PowerShell saves text as UTF-16 unless told otherwise, so read both kinds. */
export function decodeText(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(2, bytes.length - (bytes.length % 2))).swap16().toString("utf16le");
  return bytes.toString("utf8").replace(/^\uFEFF/, "");
}

export async function readConfigFile(): Promise<DetectedConfig> {
  const base = { path: configFilePath(), home: process.cwd(), demoPort: demoPort() };
  for (const file of candidatePaths()) {
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile()) continue;
      const mtime = stat.mtimeMs;
      if (stat.size > MAX_BYTES) return { ...base, found: true, mtime, error: "That file is too big to be a Siren setup. Ask your coding agent to save only the setup." };
      const parsed = parseTargetConfig(decodeText(await fs.readFile(file)));
      if (parsed.ok) return { ...base, found: true, mtime, target: parsed.target };
      if (Date.now() - mtime < STILL_WRITING_MS) return { ...base, found: false };
      return { ...base, found: true, mtime, error: parsed.error };
    } catch {
      /* not there: try the next place */
    }
  }
  return { ...base, found: false };
}

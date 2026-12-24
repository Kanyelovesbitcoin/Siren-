#!/usr/bin/env node
/* eslint-disable */
// Siren agent check from the terminal.
//
//   siren agent-check <files or folders...> [--json] [--md report.md] [--min high|medium|low]
//
// Scans pages, docs and skill files for hidden instructions, and reads agent transcripts
// (Claude Code .jsonl logs, OpenAI/Anthropic message arrays) for risky actions with no
// approval from you. Everything runs locally; nothing is sent anywhere.
// Exit code: 1 when there's a high finding, 0 otherwise (handy for CI or a git hook).

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { runAgentCheck, agentCheckMarkdown, LEVEL_WORDS } from "../src/lib/agentcheck.mjs";

const TTY = process.stdout.isTTY;
const c = (code) => (s) => (TTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const gold = (s) => (TTY ? `\x1b[38;2;212;175;55m${s}\x1b[0m` : s);
const red = c("31");
const yellow = c("33");
const green = c("32");
const dim = c("2");

const TEXT_EXT = new Set([
  ".md", ".mdx", ".markdown", ".txt", ".html", ".htm", ".xml", ".json", ".jsonl", ".ndjson", ".yaml", ".yml", ".toml",
  ".csv", ".tsv", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".rb", ".sh", ".ps1", ".ini", ".cfg", ".rst", ".svg", ".eml",
]);
const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", ".venv", "venv", "__pycache__", ".cache"]);
const MAX_FILE_BYTES = 300 * 1000 * 1000;
const MAX_FILES = 5000;

function usage(code = 0) {
  console.log(`
  ${gold("Siren agent check")}  Finds hidden tricks in files, and risky things your AI agent did without your OK

  How to use it
    npm run agent-check -- <files or folders>

  Extras (you don't need any of these)

    --min high        Only show the serious ones (or: medium)
    --md <file>       Also save the report as a file
    --json            Print the full report for another program

  Examples
    npm run agent-check -- ./skills                Check a folder of skills
    npm run agent-check -- ~/.claude/projects      Check all your Claude Code chats
`);
  process.exit(code);
}

const args = process.argv.slice(2);
if (!args.length || args.includes("--help") || args.includes("-h")) usage(0);

let asJson = false;
let mdOut = null;
let min = "low";
const inputs = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--json") asJson = true;
  else if (a === "--md") mdOut = args[++i];
  else if (a.startsWith("--md=")) mdOut = a.slice(5);
  else if (a === "--min") min = args[++i];
  else if (a.startsWith("--min=")) min = a.slice(6);
  else if (a.startsWith("-")) {
    console.error(red(`Unknown option: ${a}`));
    usage(1);
  } else inputs.push(a.startsWith("~") ? path.join(os.homedir(), a.slice(1)) : a);
}
if (!["high", "medium", "low"].includes(min)) {
  console.error(red("--min must be high, medium or low"));
  process.exit(1);
}

const files = [];
let skipped = 0;
function add(p, explicit) {
  let st;
  try {
    st = fs.statSync(p);
  } catch {
    console.error(red(`Not found: ${p}`));
    process.exitCode = 1;
    return;
  }
  if (st.isDirectory()) {
    for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
      if (files.length >= MAX_FILES) return;
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      add(path.join(p, entry.name), false);
    }
    return;
  }
  if (!st.isFile()) return;
  if (!explicit && !TEXT_EXT.has(path.extname(p).toLowerCase())) return;
  if (st.size > MAX_FILE_BYTES) {
    skipped++;
    return;
  }
  files.push({ name: path.relative(process.cwd(), p) || p, content: fs.readFileSync(p, "utf8") });
}
for (const p of inputs) add(path.resolve(p), true);
if (!files.length) {
  console.error(red("No readable text files found."));
  process.exit(1);
}

const report = runAgentCheck(files);
if (mdOut) fs.writeFileSync(mdOut, agentCheckMarkdown(report));

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const rank = { high: 0, medium: 1, low: 2 };
  const shown = report.cards.filter((f) => rank[f.level] <= rank[min]);
  const color = report.verdict === "fail" ? red : report.verdict === "warn" ? yellow : green;
  const levelTag = (l) => {
    const w = LEVEL_WORDS[l].padEnd(12);
    return l === "high" ? red(w) : l === "medium" ? yellow(w) : dim(w);
  };
  console.log(`\n  ${gold("Siren agent check")}  ${color(report.headline)}`);
  console.log(`  ${report.summary}`);
  console.log(`  ${report.nextStep}`);
  if (skipped) console.log(yellow(`  I skipped ${skipped} file${skipped === 1 ? "" : "s"} over 300 MB.`));
  console.log("");
  const sections = [
    ["What your agent did", shown.filter((f) => f.group === "did")],
    ["Hidden tricks", shown.filter((f) => f.group !== "did")],
  ];
  for (const [heading, list] of sections) {
    if (!list.length) continue;
    console.log(gold(`  ${heading}\n`));
    for (const f of list) {
      console.log(`  ${levelTag(f.level)} ${f.title}${f.count > 1 ? ` (${f.count} times)` : ""}`);
      console.log(`               ${f.detail}`);
      console.log(`               ${gold("What to do:")} ${f.fix}`);
      console.log(dim(`               ${f.places[0].file}, ${f.places[0].where}`));
      console.log(dim(`               ${f.places[0].snippet}`));
      console.log("");
    }
  }
  if (shown.length < report.cards.length) console.log(dim(`  ${report.cards.length - shown.length} smaller ones hidden by --min ${min}.\n`));
  console.log(dim("  Siren looks for tricks and risky actions it knows. It sees what an agent did, not why, and it can miss things.\n"));
  if (mdOut) console.log(dim(`  Report saved to ${mdOut}\n`));
}
if (report.verdict === "fail") process.exitCode = 1;

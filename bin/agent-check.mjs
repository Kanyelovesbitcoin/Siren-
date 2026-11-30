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
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 5000;

function usage(code = 0) {
  console.log(`
  ${gold("◉ Siren agent check")}  hidden instructions + actions you didn't approve

  Usage: siren agent-check <files or folders...> [options]

    --json            Print the full report as JSON
    --md <file>       Also save a markdown report
    --min <level>     Only show findings at or above: high | medium | low (default low)

  Examples:
    siren agent-check ./skills                      scan skill files for hidden instructions
    siren agent-check ~/.claude/projects            check your Claude Code sessions
    siren agent-check page.html session.jsonl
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
  const shown = report.findings.filter((f) => rank[f.level] <= rank[min]);
  const color = report.verdict === "fail" ? red : report.verdict === "warn" ? yellow : green;
  const levelTag = (l) => {
    const w = LEVEL_WORDS[l].toUpperCase().padEnd(12);
    return l === "high" ? red(w) : l === "medium" ? yellow(w) : dim(w);
  };
  console.log(`\n  ${gold("◉ Siren agent check")}  ${color(report.headline.toUpperCase())}`);
  console.log(`  ${report.summary}`);
  console.log(`  ${report.nextStep}`);
  console.log(
    dim(
      `  ${report.totals.files} file${report.totals.files === 1 ? "" : "s"} · ${report.totals.transcripts} agent log${report.totals.transcripts === 1 ? "" : "s"}` +
        (report.totals.transcripts ? ` · ${report.totals.actions} actions read, ${report.totals.risky} risky, ${report.totals.approved} of those had your OK` : "") +
        (skipped ? ` · ${skipped} skipped (over 25 MB)` : ""),
    ),
  );
  console.log("");
  const sections = [
    ["WHAT YOUR AGENT DID", shown.filter((f) => f.group === "did")],
    ["HIDDEN INSTRUCTIONS IT COULD READ", shown.filter((f) => f.group !== "did")],
  ];
  for (const [heading, list] of sections) {
    if (!list.length) continue;
    console.log(gold(`  ${heading}\n`));
    for (const f of list) {
      console.log(`  ${levelTag(f.level)} ${f.title}`);
      console.log(`               ${f.detail}`);
      console.log(`               ${gold("What to do:")} ${f.fix}`);
      console.log(dim(`               ${f.file} · ${f.where}`));
      console.log(dim(`               ${f.snippet}`));
      console.log("");
    }
  }
  if (shown.length < report.findings.length) console.log(dim(`  ${report.findings.length - shown.length} lower findings hidden (--min ${min}).\n`));
  console.log(dim("  Siren catches the obvious stuff. It sees what an agent did, not why, and a clean result is not proof something is safe.\n"));
  if (mdOut) console.log(dim(`  Report saved to ${mdOut}\n`));
}
if (report.verdict === "fail") process.exitCode = 1;

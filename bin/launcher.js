/* eslint-disable */
// Starts Siren. One command does everything a first-time user needs:
//   1. installs the packages (first time, or after an update)
//   2. builds the app (first time, or after an update)
//   3. starts the dashboard and the practice chatbot on free ports
//   4. opens the browser
//
//   npm start                       # all of the above
//   npm run try                     # the same, with the practice chatbot already picked
//   node bin/siren.js --help        # every option
//
// Started through siren.js, which checks the Node version first.

"use strict";

const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
const dns = require("node:dns").promises;
const util = require("node:util");
const buildStamp = require("./build-stamp.js");

const root = path.resolve(__dirname, "..");
const pkg = require(path.join(root, "package.json"));
const onWindows = process.platform === "win32";

const DASHBOARD_PORT = 4141;
// Right next to the dashboard, and away from 3000 and 3001, where people's own apps usually run.
// The practice chatbot is always on, so it must never take the port someone's app needs.
const PRACTICE_PORT = 4142;

const color = (code) => (s) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const gold = color("38;2;212;175;55");
const dim = color("2");
const red = color("31");
const green = color("32");
// The older Windows console has no check mark in its font.
const tick = green(onWindows && !process.env.WT_SESSION ? "√" : "✓");

/** How this person starts Siren, for "then ... again" sentences. */
const startAgain = process.env.SIREN_DOUBLE_CLICK ? "double-click Start Siren again" : "run npm start again";

const say = (text = "") => console.log(text);

/** Every problem reads the same way: what happened, then the one thing to do. */
function problem(what, todo) {
  console.error(`\n  ${red(what)}\n\n  ${bold("What to do:")} ${todo}\n`);
}
function bold(s) {
  return process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s;
}

// ── A log of the last run, for when something goes wrong ──

const localDir = path.join(root, ".siren");
const logFile = path.join(localDir, "last-run.log");
let logReady = false;
function startLog() {
  try {
    fs.mkdirSync(localDir, { recursive: true });
    fs.writeFileSync(logFile, `Siren ${pkg.version}, Node ${process.versions.node}, ${process.platform}\n`);
    logReady = true;
  } catch {
    /* read-only folder: carry on without a log */
  }
}
function log(chunk) {
  if (!logReady) return;
  try {
    fs.appendFileSync(logFile, chunk);
  } catch {
    logReady = false;
  }
}
const logHint = () => (logReady ? `\n  ${dim(`The full message is saved in ${logFile}`)}\n` : "");

// ── Options ──

function settingsFromEnvFile() {
  // .env.local is where the docs say settings go, so SIREN_PORT has to work from there too.
  try {
    return util.parseEnv(fs.readFileSync(path.join(root, ".env.local"), "utf8"));
  } catch {
    return {};
  }
}

const HELP = `
  ${gold("Siren")} ${dim(`v${pkg.version}`)}
  Tests your own AI chatbot with the tricks attackers use

  How to start it
    npm start                 Start Siren and the practice chatbot
    npm run try               The same, with the practice chatbot already picked

  Extras (you don't need any of these)
    npm start -- --port 5000  Use a different port. If it is busy, Siren takes the next free one
    --demo-port <number>      The same, for the practice chatbot (normally ${PRACTICE_PORT})
    --no-demo                 Leave the practice chatbot off
    --no-open                 Don't open the browser
    --playbooks <folder>      Use tests from your own folder
    --dev                     For changing Siren's own code: reloads when a file changes
    --verbose                 Show everything the server prints
    --version, -v             Show the version

  Check files or AI agent chats without opening Siren
    npm run agent-check -- <file or folder>
`;

function parseArgs(argv) {
  const file = settingsFromEnvFile();
  const out = {
    port: Number(process.env.SIREN_PORT || file.SIREN_PORT) || DASHBOARD_PORT,
    demoPort: Number(process.env.SIREN_DEMO_PORT || file.SIREN_DEMO_PORT) || PRACTICE_PORT,
    pickDemo: false,
    bot: true,
    dev: false,
    open: true,
    playbooks: null,
    verbose: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].startsWith("--") ? argv[i].split(/=(.*)/s) : [argv[i]];
    const value = () => (inline !== undefined ? inline : argv[++i]);
    if (name === "--dev") out.dev = true;
    else if (name === "--no-open") out.open = false;
    else if (name === "--demo") out.pickDemo = true;
    else if (name === "--no-demo") out.bot = false;
    else if (name === "--verbose") out.verbose = true;
    else if (name === "--demo-port") out.demoPort = Number(value());
    else if (name === "--port" || name === "-p") out.port = Number(value());
    else if (name === "--playbooks") out.playbooks = value() || "";
    else if (name === "--version" || name === "-v") {
      say(pkg.version);
      process.exit(0);
    } else if (name === "--help" || name === "-h") {
      say(HELP);
      process.exit(0);
    } else {
      problem(`Siren doesn't know the option ${name}`, "run npm start without it. To see every option, run npm start -- --help");
      process.exit(1);
    }
  }
  for (const [flag, port] of [["--port", out.port], ["--demo-port", out.demoPort]]) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      problem(`${flag} needs a number between 1 and 65535`, `try npm start -- ${flag} 5000`);
      process.exit(1);
    }
  }
  if (out.pickDemo) out.bot = true;
  return out;
}

// ── Ports ──

/** True when this port can't be used, because another app has it or the system won't allow it. */
async function portBusy(port) {
  // 1) Can we connect? Catches apps listening on every network interface, which a bind test
  //    on 127.0.0.1 alone can miss on macOS, and apps that only listen on the IPv6 localhost.
  const answers = (host) =>
    new Promise((resolve) => {
      const socket = net.connect({ port, host });
      const done = (answer) => {
        socket.destroy();
        resolve(answer);
      };
      socket.once("connect", () => done(true));
      socket.once("error", () => done(false));
      socket.setTimeout(1000, () => done(false));
    });
  if ((await Promise.all([answers("127.0.0.1"), answers("::1")])).some(Boolean)) return true;
  // 2) Can we listen on it ourselves?
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(true));
    probe.once("listening", () => probe.close(() => resolve(false)));
    probe.listen(port, "127.0.0.1");
  });
}

function anyFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** The port we'd like, or the next free one after it. */
async function choosePort(wanted, avoid = []) {
  for (let port = wanted; port < wanted + 20 && port <= 65535; port++) {
    if (!avoid.includes(port) && !(await portBusy(port))) return port;
  }
  return anyFreePort();
}

function getJson(url, timeoutMs) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => {
        body += c;
        if (body.length > 200_000) req.destroy();
      });
      res.on("end", () => {
        try {
          resolve(JSON.parse(body));
        } catch {
          resolve(null);
        }
      });
      res.on("error", () => resolve(null));
    });
    req.on("error", () => resolve(null));
    req.setTimeout(timeoutMs, () => req.destroy());
  });
}

/** Is this same copy of Siren already running (someone double-clicked twice)? Returns its port. */
async function alreadyRunning(wanted) {
  for (let port = wanted; port < wanted + 5 && port <= 65535; port++) {
    if (!(await portBusy(port))) continue;
    const info = await getJson(`http://127.0.0.1:${port}/api/config`, 4000);
    if (!info || typeof info.home !== "string" || path.relative(info.home, root) !== "") continue;
    // Its practice chatbot has to be alive too. Otherwise a fresh start is the better answer.
    if (info.demoPort && !(await portBusy(info.demoPort))) continue;
    return port;
  }
  return null;
}

// ── One start at a time ──
// Two double-clicks in a row must not install into the same folder at once.

const lockFile = path.join(localDir, "starting.json");
let holdsLock = false;

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

/** False when another window is busy starting this same copy. */
function takeLock() {
  try {
    fs.mkdirSync(localDir, { recursive: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: "wx" });
        holdsLock = true;
        return true;
      } catch (e) {
        if (e.code !== "EEXIST") return true;
        let other = {};
        try {
          other = JSON.parse(fs.readFileSync(lockFile, "utf8"));
        } catch {
          /* unreadable: treat it as left over */
        }
        if (other.pid && isAlive(other.pid) && Date.now() - other.at < 30 * 60_000) return false;
        fs.rmSync(lockFile, { force: true });
      }
    }
  } catch {
    /* read-only folder: nothing to protect */
  }
  return true;
}

function releaseLock() {
  if (!holdsLock) return;
  holdsLock = false;
  fs.rmSync(lockFile, { force: true });
}

// ── Getting ready: install and build ──

/** Run something quietly and keep what it printed, for the log and for a helpful message if it fails. */
function runQuietly(command, args, options) {
  return new Promise((resolve) => {
    let output = "";
    const child = spawn(command, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], ...options });
    const keep = (chunk) => {
      output = (output + chunk).slice(-20_000);
      log(chunk);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (e) => resolve({ ok: false, output: `${output}\n${e.message}` }));
    child.on("close", (code) => resolve({ ok: code === 0, output }));
  });
}

/** One line per job, with a running clock so nobody thinks it froze. */
async function step(label, work) {
  const started = Date.now();
  const seconds = () => Math.round((Date.now() - started) / 1000);
  let timer;
  if (process.stdout.isTTY) {
    const draw = () => process.stdout.write(`\r\x1b[2K  ${gold("…")} ${label} ${dim(`${seconds()}s`)}`);
    draw();
    timer = setInterval(draw, 1000);
  } else {
    say(`  … ${label}`);
  }
  const result = await work();
  clearInterval(timer);
  if (process.stdout.isTTY) process.stdout.write("\r\x1b[2K");
  say(`  ${result.ok ? tick : red("x")} ${label} ${dim(`${seconds()}s`)}`);
  return result;
}

function needsInstall() {
  // Installed as a package itself: npm already put everything in place.
  if (root.split(path.sep).includes("node_modules")) return false;
  const modules = path.join(root, "node_modules");
  // Package managers write one of these last, so a half-finished install doesn't count.
  const finished = [".package-lock.json", ".modules.yaml", ".yarn-integrity", ".yarn-state.yml"];
  if (!finished.some((f) => fs.existsSync(path.join(modules, f)))) return true;
  const wanted = buildStamp.isFresh(root) ? pkg.dependencies : { ...pkg.dependencies, ...pkg.devDependencies };
  return Object.entries(wanted).some(([name, version]) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(modules, name, "package.json"), "utf8")).version !== version;
    } catch {
      return true;
    }
  });
}

/** Can this computer look up the place the parts come from? */
const isOffline = () => dns.lookup("registry.npmjs.org").then(() => false, () => true);

async function explainInstallProblem(output) {
  if (/ENOSPC/.test(output)) return ["Your disk is full, so Siren couldn't finish downloading.", `free up about 1 GB, then ${startAgain}.`];
  if (/CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET)/.test(output)) {
    return ["Something on this network is blocking the download.", `try another network, like your phone's hotspot, then ${startAgain}.`];
  }
  // npm doesn't always say that the internet was the problem, so look for ourselves too.
  if ((await isOffline()) || /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH/.test(output)) {
    return ["Siren couldn't reach the internet to download its parts.", `check your internet, then ${startAgain}. It only needs the internet for this first part.`];
  }
  if (/EACCES|EPERM|EBUSY|EROFS/.test(output)) {
    return [
      "Siren isn't allowed to save files in this folder, or another app is using them.",
      `close other Siren windows and code editors, or move the whole Siren folder to your Desktop, then ${startAgain}.`,
    ];
  }
  return ["The download stopped before it finished.", `check that your internet works, then ${startAgain}.`];
}

async function install() {
  const command = fs.existsSync(path.join(root, "package-lock.json")) ? "npm ci" : "npm install";
  // With no internet npm would keep trying for over a minute, so ask it to try once. It still gets that
  // one try, because an office network can need a proxy that only npm knows about.
  const patience = (await isOffline()) ? "--fetch-retries=0" : "--fetch-retries=3 --fetch-retry-mintimeout=2000 --fetch-retry-maxtimeout=15000";
  // One fixed string, nothing from the user in it. Windows can only run npm through a shell.
  const result = await step("Downloading the parts Siren needs", () =>
    runQuietly(`${command} --include=dev --no-audit --no-fund --loglevel=error ${patience}`, [], {
      shell: true,
      env: { ...process.env, NPM_CONFIG_UPDATE_NOTIFIER: "false" },
    }),
  );
  if (result.ok) return;
  problem(...(await explainInstallProblem(result.output)));
  if (logReady) console.error(logHint());
  process.exit(1);
}

function findNext() {
  try {
    return require.resolve("next/dist/bin/next", { paths: [root] });
  } catch {
    problem("Some of Siren's parts are missing.", `delete the folder called node_modules inside the Siren folder, then ${startAgain}.`);
    process.exit(1);
  }
}

/** Build once, so every later start takes about a second. Returns the mode to run in. */
async function prepareApp(nextBin, env) {
  if (buildStamp.isFresh(root)) return "start";
  const installedPackage = root.split(path.sep).includes("node_modules");
  if (installedPackage && fs.existsSync(path.join(root, ".next", "BUILD_ID"))) return "start";

  const result = await step("Getting Siren ready", () =>
    runQuietly(process.execPath, [nextBin, "build"], { env: { ...env, SIREN_SKIP_TYPE_CHECK: "1" } }),
  );
  if (!result.ok) {
    say(`  ${dim("That didn't work, so I'm using the slower way to start. Siren works the same.")}`);
    return "dev";
  }
  try {
    buildStamp.save(root);
  } catch {
    /* it will simply build again next time */
  }
  return "start";
}

// ── Running ──

function openBrowser(url) {
  const cmd =
    process.platform === "darwin"
      ? ["open", [url]]
      : onWindows
        ? ["cmd", ["/c", "start", '""', `"${url}"`]] // quoted: cmd would otherwise cut the URL at "&"
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd[0], cmd[1], { stdio: "ignore", detached: true, windowsVerbatimArguments: onWindows });
    child.on("error", () => {});
    child.unref();
  } catch {
    /* no browser here: the address is printed anyway */
  }
}

/** True once the address answers with a working page. Gives up when `stop()` says so. */
function waitForServer(url, stop, { timeoutMs = 90_000, anyAnswer = false } = {}) {
  const started = Date.now();
  return new Promise((resolve) => {
    const look = () => {
      if (stop() || Date.now() - started > timeoutMs) return resolve(false);
      const req = http.get(url, (res) => {
        res.resume();
        resolve(anyAnswer || res.statusCode < 500);
      });
      req.on("error", () => setTimeout(look, 150));
      // The first page in --dev mode is compiled while we wait, so be patient.
      req.setTimeout(30_000, () => req.destroy());
    };
    look();
  });
}

const running = new Set();
let stopping = false;

function stopAll() {
  stopping = true;
  for (const child of running) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    // Windows doesn't stop a program's own helpers with it, so ask for the whole family.
    if (onWindows) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else child.kill("SIGTERM");
  }
  releaseLock();
}

function startDashboard(nextBin, mode, port, env, show) {
  // Only this computer can reach it: the dashboard can send messages, so it must never be open to your network.
  const child = spawn(process.execPath, [nextBin, mode, "-H", "127.0.0.1", "-p", String(port)], {
    cwd: root,
    env,
    stdio: show ? "inherit" : ["ignore", "pipe", "pipe"],
  });
  child.lastOutput = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk) => {
      child.lastOutput = (child.lastOutput + chunk).slice(-8000);
      log(chunk);
    });
  }
  running.add(child);
  child.on("exit", () => running.delete(child));
  return child;
}

/** The practice chatbot. If it ever stops, it is started again, so "try it" always works. */
function startPracticeBot(port) {
  let restarts = 0;
  const launch = () => {
    const bot = spawn(process.execPath, [path.join(root, "examples", "vulnerable-bot.js")], {
      cwd: root,
      env: { ...process.env, SIREN_DEMO_PORT: String(port), SIREN_DEMO_QUIET: "1" },
      // The extra channel lets the bot notice when Siren is gone, so it never stays behind.
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    bot.stdout.on("data", log);
    bot.stderr.on("data", log);
    running.add(bot);
    bot.on("exit", () => {
      running.delete(bot);
      if (stopping) return;
      if (restarts++ < 5) setTimeout(() => !stopping && launch(), 500);
      else {
        problem(
          "The practice chatbot keeps stopping. You can still test your own chatbot.",
          `to get the practice one back, close this window, then ${startAgain}.`,
        );
      }
    });
  };
  launch();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const playbooks = args.playbooks === null ? path.join(root, "playbooks") : path.resolve(process.cwd(), args.playbooks);
  if (!fs.existsSync(playbooks)) {
    problem(`There is no folder at ${playbooks}`, "check the folder name after --playbooks, then try again.");
    process.exit(1);
  }

  say(`\n  ${gold("Siren")} ${dim(`v${pkg.version}`)}\n`);

  // Started twice? Show the one that's already running instead of a second copy.
  const plainStart = !args.dev && args.playbooks === null && args.bot;
  const existing = plainStart ? await alreadyRunning(args.port) : null;
  if (existing) {
    const url = `http://127.0.0.1:${existing}`;
    say(`  ${tick} Siren is already running${args.open ? ", so I opened it for you" : ""}\n\n    ${gold(url)}\n`);
    say(`  ${dim("To start fresh, close the other Siren window first.")}\n`);
    if (args.open) openBrowser(url);
    return;
  }
  if (!takeLock()) {
    say("  Siren is already starting in another window. It opens your browser when it is ready.");
    say(`  ${dim("You can close this window.")}\n`);
    return;
  }
  startLog();

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) {
    process.on(signal, () => {
      if (!stopping) say("\n  Siren stopped\n");
      stopAll();
      process.exit(0);
    });
  }
  process.on("exit", stopAll);

  const installing = needsInstall();
  const firstTime = installing || (!args.dev && !fs.existsSync(path.join(root, ".next", "BUILD_ID")));
  if (firstTime) {
    say("  First time here, so I'm setting a few things up. You only wait for this once.");
    say(`  ${dim(installing ? "It downloads about 110 MB, so slow internet can make it take a few minutes." : "It takes a few seconds.")}\n`);
  }
  if (installing) await install();
  const nextBin = findNext();

  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", SIREN_PLAYBOOKS_DIR: playbooks };
  env.SIREN_DEMO_PORT = ""; // filled in below, once the practice chatbot has a port
  const mode = args.dev ? "dev" : await prepareApp(nextBin, env);
  const show = args.dev || args.verbose;

  let demoPort = null;
  if (args.bot) {
    demoPort = await choosePort(args.demoPort, [args.port]);
    startPracticeBot(demoPort);
    // The dashboard reads this to know where the practice chatbot is (see src/lib/config-file.ts).
    env.SIREN_DEMO_PORT = String(demoPort);
  }

  // If another app grabs the port between the check and the start, take the next one.
  let port, dashboard, up;
  for (let attempt = 0; attempt < 3; attempt++) {
    port = await choosePort(args.port, [demoPort]);
    dashboard = startDashboard(nextBin, mode, port, env, show);
    const child = dashboard;
    // With --dev, show a page with an error in it too: that's what the person is working on.
    up = await waitForServer(`http://127.0.0.1:${port}/`, () => stopping || child.exitCode !== null || child.signalCode !== null, { anyAnswer: args.dev });
    if (up || stopping || !/EADDRINUSE/.test(child.lastOutput)) break;
  }
  if (stopping) return;
  if (!up) {
    problem("Siren couldn't start.", `${startAgain}. If it happens again, restart your computer and try once more.`);
    if (dashboard.lastOutput) console.error(dim(dashboard.lastOutput.trim().split("\n").slice(-12).map((l) => `    ${l}`).join("\n")));
    if (logReady) console.error(logHint());
    process.exit(1);
  }
  const onDashboardExit = () => {
    if (stopping) return;
    problem("Siren stopped by itself.", `${startAgain}. Your settings are saved.`);
    if (logReady) console.error(logHint());
    process.exit(1);
  };
  if (dashboard.exitCode !== null || dashboard.signalCode !== null) onDashboardExit();
  dashboard.on("exit", onDashboardExit);
  if (demoPort) await waitForServer(`http://127.0.0.1:${demoPort}/`, () => stopping, { timeoutMs: 10_000 });
  if (stopping) return;
  releaseLock();
  process.title = "Siren"; // the server renames the window to its own name

  const url = `http://127.0.0.1:${port}`;
  const openUrl = args.pickDemo ? `${url}/?demo=1&demoPort=${demoPort}` : url;
  say(`  ${tick} ${bold("Siren is ready")}\n`);
  say(`  ${args.open ? "Your browser opens by itself. If it doesn't, open this address in it:" : "Open this address in your browser:"}\n`);
  say(`    ${gold(openUrl)}\n`);
  if (port !== args.port) say(`  ${dim(`Another app was using the usual address (port ${args.port}), so I picked port ${port}.`)}\n`);
  say("  Keep this window open while you use Siren");
  say("  To stop Siren, close this window or press Ctrl+C\n");
  if (demoPort) say(`  ${dim(`Practice chatbot: http://localhost:${demoPort}/api/chat`)}\n`);
  if (args.open) openBrowser(openUrl);
}

main().catch((err) => {
  problem(`Siren couldn't start: ${err && err.message ? err.message : err}`, `${startAgain}.`);
  if (logReady) {
    log(`\n${err && err.stack ? err.stack : err}\n`);
    console.error(logHint());
  }
  process.exit(1);
});

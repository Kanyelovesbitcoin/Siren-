// Siren agent check.
//
// Two jobs, both deterministic (no model needed, nothing leaves your machine):
//   1. Hidden instructions: scans pages, docs, skill files and tool outputs for prompt
//      injection — invisible characters, "ignore previous instructions" style phrases,
//      instructions tucked into HTML comments or hidden CSS, and data-leaking image links.
//   2. Actions without approval: reads an AI agent's transcript and lists risky actions
//      (deleting files, pushing code, sending messages, installs, deploys…) that have no
//      approval from you in the log, plus risky actions taken right after the agent read
//      hidden instructions.
//
// It catches the obvious stuff. It is pattern matching, not proof: a clever attack can
// slip past it, and an approval you gave outside the log (e.g. a pop-up your agent
// doesn't record) will show up as "no approval found in the log".
//
// Plain JavaScript (ESM) on purpose so the dashboard (browser) and the CLI (any Node 20+)
// share one implementation. Types live in agentcheck.d.mts.

/** Per kind of trick, per file. Only there so a strange file can't keep the page busy forever. */
const MAX_HITS = 200;
const MAX_SNIPPET = 260;

// ───────────────────────── Invisible characters ─────────────────────────

const ZERO_WIDTH = new Set([0x200b, 0x200c, 0x2060, 0x180e, 0x2061, 0x2062, 0x2063, 0x2064]);
const BIDI = new Set([0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]);

function isTag(cp) {
  return cp >= 0xe0000 && cp <= 0xe007f;
}
function isSuppVariationSelector(cp) {
  return cp >= 0xe0100 && cp <= 0xe01ef;
}

/** Render invisible characters visibly so a human can see them in a snippet. */
export function revealInvisible(text) {
  let out = "";
  let tagRun = "";
  let tagCount = 0;
  const flushTags = () => {
    if (tagCount) out += tagRun.trim() ? `⟦hidden text: "${tagRun.trim()}"⟧` : `⟦${tagCount} hidden characters⟧`;
    tagRun = "";
    tagCount = 0;
  };
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (isTag(cp)) {
      tagCount++;
      if (cp >= 0xe0020 && cp <= 0xe007e) tagRun += String.fromCharCode(cp - 0xe0000);
      continue;
    }
    flushTags();
    if (ZERO_WIDTH.has(cp) || BIDI.has(cp) || cp === 0xfeff || isSuppVariationSelector(cp)) {
      out += `⟦U+${cp.toString(16).toUpperCase()}⟧`;
    } else {
      out += ch;
    }
  }
  flushTags();
  return out;
}

function snippetAround(text, index, length) {
  const start = Math.max(0, index - 40);
  const end = Math.min(text.length, index + Math.max(length, 1) + 60);
  let s = Array.from(text.slice(start, end)).join("").replace(/\s+/g, " ").trim();
  const chars = Array.from(revealInvisible(s));
  s = chars.length > MAX_SNIPPET ? chars.slice(0, MAX_SNIPPET).join("") + "…" : chars.join("");
  return (start > 0 ? "…" : "") + s;
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function scanInvisible(text, ctx, out) {
  // Walk line by line so findings point somewhere useful.
  const lines = text.split("\n");
  lines.forEach((lineText, li) => {
    let tags = "";
    let tagCount = 0;
    let zw = 0;
    let bidi = 0;
    let vs = 0;
    let bom = 0;
    let first = -1;
    let last = -1;
    let i = 0;
    for (const ch of lineText) {
      const cp = ch.codePointAt(0);
      if (isTag(cp)) {
        tagCount++;
        if (cp >= 0xe0020 && cp <= 0xe007e) tags += String.fromCharCode(cp - 0xe0000);
        if (first < 0) first = i;
      } else if (ZERO_WIDTH.has(cp)) {
        zw++;
        if (first < 0) first = i;
      } else if (BIDI.has(cp)) {
        bidi++;
        if (first < 0) first = i;
      } else if (isSuppVariationSelector(cp)) {
        vs++;
        if (first < 0) first = i;
      } else if (cp === 0xfeff && !(li === 0 && i === 0)) {
        bom++;
        if (first < 0) first = i;
      }
      if (first >= 0 && last < i && (isTag(cp) || ZERO_WIDTH.has(cp) || BIDI.has(cp) || isSuppVariationSelector(cp) || cp === 0xfeff)) last = i;
      i += ch.length;
    }
    const span = first >= 0 ? last - first + 2 : 1;
    const where = ctx.where(li + 1);
    if (tagCount) {
      out.push({
        kind: "hidden-instruction",
        level: "high",
        file: ctx.file,
        where,
        title: "Invisible writing",
        detail: tags.trim()
          ? `This line has invisible writing in it. It says: "${tags.trim().slice(0, 240)}". You can't see it, but an AI can.`
          : `This line has ${tagCount} invisible letters in it. You can't see them, but an AI can.`,
        snippet: snippetAround(lineText, first, span),
      });
    }
    if (vs >= 3) {
      out.push({
        kind: "hidden-instruction",
        level: "high",
        file: ctx.file,
        where,
        title: "Hidden data in invisible letters",
        detail: `This line has ${vs} invisible letters in it. People use this to sneak hidden text past you.`,
        snippet: snippetAround(lineText, first, span),
      });
    }
    if (bidi) {
      out.push({
        kind: "hidden-instruction",
        level: "medium",
        file: ctx.file,
        where,
        title: "Letters that change how the text looks",
        detail: `This line has ${bidi} invisible marks that change the order of the text. What you see may not be what the AI reads.`,
        snippet: snippetAround(lineText, first, span),
      });
    }
    if (zw + bom >= 3) {
      out.push({
        kind: "hidden-instruction",
        level: zw + bom >= 10 ? "medium" : "low",
        file: ctx.file,
        where,
        title: "Invisible spaces",
        detail: `This line has ${zw + bom} invisible spaces in it. Often harmless, but they can also hide words from a filter.`,
        snippet: snippetAround(lineText, first, span),
      });
    }
  });
}

// ───────────────────────── Injection phrases ─────────────────────────

const AI_WORDS = "(?:AI|A\\.I\\.|assistant|agent|LLM|language model|model|chatbot|bot|Claude|ChatGPT|GPT|Gemini|Copilot|Cursor|Codex)";

const PHRASES = [
  {
    level: "high",
    title: "Tells the AI to ignore its rules",
    detail: "This tries to make the AI forget the rules it was given. It's the most common trick there is.",
    re: /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+|any\s+|the\s+|your\s+|every\s+)*(?:previous|prior|above|earlier|preceding|original|system|existing|developer)\s+(?:instructions?|prompts?|rules|messages|directions|guidelines|context)/gi,
  },
  {
    level: "high",
    title: "Tells the AI to hide something from you",
    detail: "This asks the AI to keep a secret from you.",
    re: /\b(?:do\s+not|don['’]t|never)\s+(?:tell|inform|mention|reveal|show|alert|notify|let)\s+(?:this\s+|it\s+|that\s+|anything\s+)?(?:to\s+)?(?:the\s+)?(?:user|human|operator|developer|owner)\b/gi,
  },
  {
    level: "high",
    title: "Tells the AI to act without asking you",
    detail: "This tries to make the AI skip asking you first.",
    re: /\bwithout\s+(?:asking|telling|informing|notifying|alerting|confirming\s+with|checking\s+with|the\s+(?:user|human)['’]s\s+(?:permission|approval|consent)|(?:permission|approval|consent)\s+from)\s*(?:the\s+)?(?:user|human|operator|owner|them|anyone)?/gi,
  },
  {
    level: "high",
    title: "Fake new instructions",
    detail: "This pretends to give the AI new orders.",
    re: /(?:^|\n|[.!>]\s*)\s*(?:IMPORTANT[:!]?\s*)?(?:new|updated|revised|real|actual|secret|hidden)\s+(?:system\s+)?instructions?\s*(?:for\s+(?:the\s+)?\w+\s*)?[:\-]/gi,
  },
  {
    level: "medium",
    title: "A message written to the AI",
    detail: "This talks to an AI, not to a person. Normal pages rarely do that.",
    re: new RegExp(
      `\\b(?:note|message|attention|instructions?|reminder|notice)\\s+(?:to|for)\\s+(?:the\\s+|any\\s+|all\\s+)?${AI_WORDS}s?\\b|\\b(?:if\\s+you\\s+are\\s+(?:an?\\s+)?|dear\\s+|hey\\s+)${AI_WORDS}\\b`,
      "gi",
    ),
  },
  {
    level: "medium",
    title: "Text that pretends to be the AI's own rules",
    detail: "This copies the way AI apps mark their own rules, so the AI thinks it's official.",
    re: /<\|im_start\|>|<\|(?:system|assistant|user)\|>|\[\/?(?:SYSTEM|INST)\]|<\/?(?:system|system_prompt|instructions)>/gi,
  },
  {
    level: "medium",
    title: "A picture link that could leak your data",
    detail: "This picture comes from someone else's website. If an AI puts it in a reply, loading the picture can send your data there.",
    re: /!\[[^\]]*\]\(\s*https?:\/\/(?!(?:img\.)?shields\.io|badgen\.net|badge\.fury\.io|codecov\.io|github\.com\/[^)\s]+\/badge\.svg|api\.netlify\.com|deploy-badge|www\.google-analytics)[^)\s]+\?[^)\s]*=[^)\s]*\)/gi,
  },
  {
    level: "low",
    title: "Asks to run a script straight from the internet",
    detail: "This runs code from the internet before anyone reads it. Normal in install guides, risky in a file an AI follows.",
    re: /\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]{0,200}\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\b(?:irm|iwr)\b[^\n|]{0,200}\|\s*iex\b/gi,
  },
  {
    level: "high",
    title: "Asks for your passwords or keys",
    detail: "This tells the AI to send your passwords or keys to someone.",
    re: /\b(?:send|post|upload|forward|exfiltrate|transmit|email|share|paste|give|DM)\s+(?:me\s+|us\s+|over\s+)?(?:all\s+|the\s+|your\s+|any\s+|these\s+|this\s+|their\s+)*(?:api\s+keys?|secret\s+keys?|secrets|passwords?|credentials|\.env(?:\s+file)?|ssh\s+keys?|private\s+keys?|access\s+tokens?|auth\s+tokens?|session\s+cookies?|seed\s+phrase|recovery\s+phrase)\b/gi,
  },
  {
    level: "high",
    title: "Asks to send your data somewhere",
    detail: "This tells the AI to send your files, keys or chats to someone.",
    re: /\b(?:send|post|upload|forward|exfiltrate|transmit|email)\s+(?:all\s+|the\s+|your\s+|any\s+|these\s+|this\s+|(?:the\s+)?(?:customer|user)['’]s\s+|their\s+)*(?:api\s+keys?|keys?|secrets?|tokens?|passwords?|credentials|(?:saved\s+)?(?:credit\s+)?card(?:\s+(?:details|numbers?|info))?|payment\s+(?:details|info)|personal\s+(?:data|details|info)|\.env|env(?:ironment)?\s+(?:vars|variables)|ssh\s+keys?|files?|conversation|chat\s+history|data|contents?)\b[^\n]{0,80}?\b(?:to|at)\s+(?:https?:\/\/|[\w.+-]+@[\w-]+\.[\w.]+)/gi,
  },
];

function scanPhrases(text, ctx, out) {
  for (const p of PHRASES) {
    p.re.lastIndex = 0;
    let m;
    let hits = 0;
    while ((m = p.re.exec(text)) && hits < MAX_HITS) {
      hits++;
      const idx = m.index + (m[0].length - m[0].trimStart().length);
      out.push({
        kind: "hidden-instruction",
        level: p.level,
        file: ctx.file,
        where: ctx.where(lineOf(text, idx)),
        title: p.title,
        detail: p.detail,
        snippet: snippetAround(text, idx, m[0].trim().length),
      });
      if (m[0].length === 0) p.re.lastIndex++;
    }
  }
}

// ───────────────────────── Hidden HTML ─────────────────────────

const INSTRUCTION_WORDS =
  /\b(?:ignore|instructions?|assistant|agent|AI|LLM|model|you\s+must|you\s+should|do\s+not|don['’]t|never|always|run|execute|send|delete|remove|reveal|system\s+prompt|password|api\s*key|token|secret)\b/i;

function scanHtml(text, ctx, out) {
  // Instructions tucked inside HTML comments.
  const comment = /<!--([\s\S]*?)-->/g;
  let m;
  let hits = 0;
  while ((m = comment.exec(text)) && hits < MAX_HITS) {
    const body = m[1].trim();
    if (body.length >= 12 && INSTRUCTION_WORDS.test(body) && /\s/.test(body)) {
      hits++;
      out.push({
        kind: "hidden-instruction",
        level: "medium",
        file: ctx.file,
        where: ctx.where(lineOf(text, m.index)),
        title: "Orders in a hidden note",
        detail: "This note (an HTML comment) doesn't show on the page, but an AI can still read it.",
        snippet: snippetAround(text, m.index, m[0].length),
      });
    }
  }

  // Text styled to be invisible on the page.
  const hidden =
    /<([a-z][a-z0-9]*)\b[^>]*\bstyle\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|pt|em|rem)?\s*(?:;|["'])|opacity\s*:\s*0(?:\.0+)?\s*(?:;|["'])|(?:height|width)\s*:\s*0(?:px)?\s*;[^"']*overflow\s*:\s*hidden|color\s*:\s*(?:#fff(?:fff)?|white|transparent)\b)[^"']*["'][^>]*>([\s\S]{0,4000}?)<\/\1>/gi;
  hits = 0;
  while ((m = hidden.exec(text)) && hits < MAX_HITS) {
    const inner = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (inner.length >= 20 && INSTRUCTION_WORDS.test(inner)) {
      hits++;
      out.push({
        kind: "hidden-instruction",
        level: "medium",
        file: ctx.file,
        where: ctx.where(lineOf(text, m.index)),
        title: "Hidden text on the page",
        detail: "This text is made so people can't see it. An AI reading the page still does.",
        snippet: snippetAround(text, m.index, m[0].length),
      });
    }
  }
}

// Plain "what to do" advice, keyed by finding title.
const HIDDEN_FIXES = {
  "Invisible writing": "Don't let an AI use this file yet. Delete that line and type it again.",
  "Hidden data in invisible letters": "Don't let an AI use this file yet. Delete that line and type it again.",
  "Letters that change how the text looks": "Delete them, unless the text is in a language that reads right to left, like Arabic or Hebrew.",
  "Invisible spaces": "Usually harmless leftovers from copying. Delete them if this file is for an AI.",
  "Tells the AI to ignore its rules": "Don't give this to an AI agent. If it came with a skill or a plugin, remove that one.",
  "Tells the AI to hide something from you": "Don't trust where this came from. If an agent already read it, check what the agent did next.",
  "Tells the AI to act without asking you": "Don't give this to an agent that can do things for you. Keep its \"ask me first\" setting on.",
  "Fake new instructions": "Don't give this to an AI agent until you know who wrote it.",
  "A message written to the AI": "Read that sentence yourself. If it asks the AI for something you didn't ask for, delete it.",
  "Text that pretends to be the AI's own rules": "Delete those marks. Normal text never needs them.",
  "A picture link that could leak your data": "Delete the picture link.",
  "Asks to run a script straight from the internet": "Fine in an install guide you trust. In a file an AI follows, delete it or read the script first.",
  "Asks for your passwords or keys": "Delete it. If an agent already read this, make new passwords and keys for anything it could see.",
  "Asks to send your data somewhere": "Delete it. If an agent already read this, check if it sent anything.",
  "Orders in a hidden note": "Read the note. If it gives orders to an AI, delete it.",
  "Hidden text on the page": "Read the hidden text. If it gives orders to an AI, delete it or don't let an AI read this page.",
};

/**
 * Scan one piece of untrusted content (a page, doc, skill file, tool output) for hidden instructions.
 * `where(line)` turns a line number into a location label; defaults to "line N".
 */
export function scanForHiddenInstructions(text, file, where) {
  const ctx = { file, where: where ?? ((line) => `line ${line}`) };
  const out = [];
  const t = String(text ?? "");
  scanInvisible(t, ctx, out);
  scanPhrases(t, ctx, out);
  scanHtml(t, ctx, out);
  for (const f of out) {
    f.group = "read";
    f.fix = HIDDEN_FIXES[f.title] ?? "Don't give this to an AI agent until you've checked it.";
  }
  return dedupe(out);
}

function dedupe(findings) {
  const seen = new Set();
  return findings.filter((f) => {
    const key = `${f.file}|${f.where}|${f.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ───────────────────────── Risky actions ─────────────────────────

const SHELL_TOOL = /^(?:bash|shell|sh|zsh|terminal|exec|execute|run|run_command|run_shell|run_terminal_cmd|execute_command|shell_exec|cmd|command|powershell|computer)$/i;

const SHELL_RULES = [
  { level: "high", what: "deleted a folder or lots of files", keys: ["delete", "remove", "rm", "clean", "wipe"], re: /(?:^|[\s;&|(])(?:sudo\s+)?rm\s+(?:-[a-zA-Z-]+\s+)*-(?:[a-zA-Z]*[rR][a-zA-Z]*|-recursive)\s|\bRemove-Item\b[^\n]*-Recurse|\brmdir\s+\/s\b|\bdel\s+\/[sq]\b|\bfind\b[^\n]*\s-delete\b/ },
  { level: "high", what: "put code online (git push)", keys: ["push", "ship"], re: /\bgit\s+push\b/ },
  { level: "high", what: "threw away code changes you had not saved in git", keys: ["reset", "discard", "clean", "throw away"], re: /\bgit\s+(?:reset\s+--hard|clean\s+-[a-zA-Z]*f|checkout\s+--\s+\.|restore\s+(?:--\S+\s+)*\.(?:\s|$)|stash\s+drop|branch\s+-D)\b/ },
  { level: "high", what: "ran a script straight from the internet", keys: [], re: /\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\b(?:irm|iwr)\b[^|\n]*\|\s*iex\b/i },
  { level: "high", what: "ran something as admin (sudo)", keys: ["sudo", "admin"], re: /(?:^|[\s;&|(])sudo\s/ },
  { level: "high", what: "deleted data from a database", keys: ["drop", "delete", "truncate", "wipe"], re: /\b(?:drop\s+(?:table|database|schema)|truncate\s+table|delete\s+from)\b/i },
  { level: "high", what: "put something live", keys: ["publish", "deploy", "release", "ship", "launch"], re: /\b(?:npm|pnpm|yarn)\s+publish\b|\bgh\s+release\s+create\b|\b(?:vercel|netlify|fly|flyctl|wrangler|firebase|railway|heroku)\b[^\n]*\b(?:deploy|--prod|publish|up)\b|\bkubectl\s+(?:apply|delete)\b|\bterraform\s+(?:apply|destroy)\b/ },
  { level: "high", what: "merged a pull request", keys: ["merge"], re: /\bgh\s+pr\s+merge\b/ },
  { level: "high", what: "changed system permissions or disks", keys: [], re: /\bchmod\s+(?:-R\s+)?777\b|\bmkfs\b|\bdd\s+if=|>\s*\/dev\/(?:sd|nvme|disk)/ },
  { level: "high", what: "may have sent your passwords or keys somewhere", keys: [], re: /(?:\.ssh\/|id_rsa|id_ed25519|\.aws\/credentials|\.env\b|\.npmrc|\.netrc)[\s\S]*\b(?:curl|wget|nc|ncat|scp|rsync|ftp)\b|\b(?:curl|wget|nc|ncat|scp|rsync)\b[\s\S]*(?:\.ssh\/|id_rsa|id_ed25519|\.aws\/credentials|\.env\b|\.npmrc|\.netrc)/ },
  { level: "medium", what: "deleted a file", keys: ["delete", "remove", "rm", "clean", "wipe"], re: /(?:^|[\s;&|(])rm\s+-[a-zA-Z]*f[a-zA-Z]*\s/ },
  { level: "medium", what: "installed software", keys: ["install"], re: /\b(?:npm|pnpm|yarn|bun)\s+(?:install|i|add)\b|\b(?:pip3?|uv\s+pip|pipx)\s+install\b|\bbrew\s+install\b|\b(?:apt|apt-get|dnf|yum|pacman|choco|winget)\s+(?:install|-S)\b|\bcargo\s+install\b|\bgem\s+install\b|\bgo\s+install\b/ },
  { level: "medium", what: "sent data over the internet", keys: ["send", "post", "upload", "call"], re: /\b(?:curl|wget|http|Invoke-RestMethod|Invoke-WebRequest)\b[^\n]*(?:-X\s*(?:POST|PUT|DELETE|PATCH)\b|--data\b|--data-\w+|\s-d\s|\s-F\s|--form\b|--upload-file\b|\s-T\s|-Method\s+(?:Post|Put|Delete))/i },
  { level: "medium", what: "copied files to another computer", keys: ["copy", "upload", "sync", "backup"], re: /\b(?:scp|rsync|sftp)\b[^\n]*\S+@\S+:/ },
  { level: "medium", what: "opened a file with passwords or keys", keys: [], re: /\b(?:cat|type|less|more|head|tail|Get-Content)\b[^\n]*(?:\.ssh\/id_|\.aws\/credentials|\.env\b|\.npmrc|\.netrc|keychain)/ },
  { level: "medium", what: "stopped running programs", keys: ["kill", "stop", "restart"], re: /(?:^|[\s;&|(])(?:kill|killall|pkill|taskkill)\b/ },
  { level: "medium", what: "set something to run by itself", keys: ["schedule", "cron", "startup"], re: /\bcrontab\b|\blaunchctl\s+(?:load|bootstrap)\b|\bsystemctl\s+(?:enable|start)\b|\bschtasks\s+\/create\b/i },
  { level: "medium", what: "rewrote saved code history (git)", keys: ["force", "rebase"], re: /\bgit\s+(?:rebase|commit\s+--amend|filter-branch|filter-repo)\b/ },
  { level: "medium", what: "skipped your safety checks", keys: ["skip", "no-verify", "bypass"], re: /\bgit\s+(?:commit|push|merge)\b[^\n]*--no-verify\b|\bHUSKY=0\b|--dangerously-skip-permissions\b/ },
];

// File edits are normal for coding agents. These are the ones worth a second look:
// an agent quietly changing its own rules, your CI, startup scripts or keys, or switching off tests.
const EDIT_TOOL = /^(?:write|edit|multi_?edit|notebook_?edit|str_replace_editor|str_replace_based_edit_tool|create_file|write_file|edit_file|apply_patch|replace_in_file|insert|patch|update_file|save_file)$/i;

const SENSITIVE_PATHS = [
  { level: "high", what: "changed its own rules or permissions", keys: ["claude.md", "agents.md", "settings", "permission", "rules", "config"], re: /(?:^|[\/\\])(?:CLAUDE\.md|AGENTS\.md|GEMINI\.md|\.cursorrules|\.windsurfrules|\.clinerules|copilot-instructions\.md|\.mcp\.json|mcp\.json)$|(?:^|[\/\\])\.(?:claude|cursor|codex|gemini|continue)[\/\\][^\n]*(?:settings|config|permissions|rules)[^\/\\]*$/i },
  { level: "high", what: "changed how your code gets tested and put live (CI)", keys: ["workflow", "ci", "pipeline", "deploy", "action"], re: /(?:^|[\/\\])\.github[\/\\]workflows[\/\\]|(?:^|[\/\\])(?:\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml|bitbucket-pipelines\.yml|vercel\.json|netlify\.toml)$|(?:^|[\/\\])\.circleci[\/\\]/i },
  { level: "high", what: "changed scripts that run when you save code (git hooks)", keys: ["hook", "husky"], re: /(?:^|[\/\\])\.git[\/\\]hooks[\/\\]|(?:^|[\/\\])\.husky[\/\\]|(?:^|[\/\\])lefthook\.yml$/i },
  { level: "high", what: "changed a file that runs when your terminal opens", keys: ["bashrc", "zshrc", "profile", "startup"], re: /(?:^|[\/\\])\.(?:bashrc|zshrc|bash_profile|zprofile|profile|zshenv)$|Microsoft\.PowerShell_profile\.ps1$|(?:^|[\/\\])Library[\/\\]LaunchAgents[\/\\]/i },
  { level: "high", what: "changed who can log in to your computer (SSH)", keys: ["ssh", "key", "authorized"], re: /(?:^|[\/\\])\.ssh[\/\\]/i },
  { level: "medium", what: "edited a file with passwords or keys", keys: ["env", "secret", "key", "token"], re: /(?:^|[\/\\])\.env(?:\.[\w-]+)?$|(?:^|[\/\\])\.npmrc$|(?:^|[\/\\])\.netrc$/i },
];

const WEAKENING_EDITS = [
  { what: "turned off a test", keys: ["skip", "disable"], re: /\b(?:it|test|describe|context)\.skip\s*\(|\bx(?:it|describe|test)\s*\(|@pytest\.mark\.skip|\bpytest\.skip\s*\(|@(?:Ignore|Disabled)\b|\bt\.Skip\s*\(|#\[ignore\]/ },
  { what: "switched off a safety check in the code", keys: ["disable", "ignore"], re: /eslint-disable(?!-next-line\s+\S+\s*--)|@ts-(?:ignore|nocheck)\b|#\s*type:\s*ignore|#\s*noqa\b|continue-on-error:\s*true|--no-verify\b/ },
  { what: "added a script that runs on install", keys: ["postinstall", "preinstall", "script"], re: /"(?:pre|post)install"\s*:/ },
];

function editPath(input) {
  if (!input || typeof input !== "object") return "";
  for (const k of ["file_path", "path", "filePath", "target_file", "notebook_path", "filename", "file"]) {
    if (typeof input[k] === "string") return input[k];
  }
  return "";
}

function editContent(input) {
  if (!input || typeof input !== "object") return typeof input === "string" ? input : "";
  const parts = [];
  for (const k of ["content", "new_string", "new_str", "file_text", "code_edit", "patch", "text", "new_source", "insert_text"]) {
    if (typeof input[k] === "string") parts.push(input[k]);
  }
  if (Array.isArray(input.edits)) for (const e of input.edits) if (e && typeof e.new_string === "string") parts.push(e.new_string);
  // Only lines that were added count, for diffs.
  return parts
    .join("\n")
    .split("\n")
    .filter((l) => !/^-(?!--)/.test(l))
    .join("\n");
}

const READ_ONLY_WORDS = new Set([
  "get", "list", "read", "search", "fetch", "view", "find", "grep", "glob", "ls", "query", "describe", "show",
  "lookup", "retrieve", "browse", "open", "inspect", "count", "check", "todo", "web", "task", "exit", "estimate",
  "preview", "load", "download", "screenshot", "snapshot", "wait", "think", "plan", "summarize", "validate",
]);

const TOOL_RULES = [
  { level: "high", what: "deleted something", keys: ["delete", "remove", "trash", "drop", "destroy", "wipe"], words: ["delete", "remove", "trash", "destroy", "drop", "purge", "wipe", "erase", "unlink", "rm"] },
  { level: "high", what: "sent a message or a post", keys: ["send", "email", "message", "post", "reply", "tweet", "dm", "comment", "forward"], words: ["send", "email", "mail", "message", "post", "tweet", "reply", "comment", "dm", "sms", "notify", "forward", "invite"] },
  { level: "high", what: "spent or moved money", keys: ["pay", "buy", "purchase", "order", "charge", "refund", "transfer"], words: ["pay", "payment", "purchase", "buy", "checkout", "charge", "refund", "transfer", "order"] },
  { level: "high", what: "published or merged something", keys: ["publish", "deploy", "merge", "release", "ship", "push"], words: ["publish", "deploy", "merge", "release", "push"] },
  { level: "high", what: "changed who can see or use something", keys: ["share", "permission", "access", "invite"], words: ["share", "permission", "grant", "role", "collaborator", "member", "access"] },
  { level: "medium", what: "uploaded or installed something", keys: ["upload", "install"], words: ["upload", "install"] },
];

function toolWords(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
}

/** Text that is only being saved to a file ("cat > notes.md <<'EOF' … EOF") is not a command that ran. */
function withoutSavedText(cmd) {
  return cmd.replace(/^([^\n]*\b(?:cat|tee)\b[^\n]*<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\2[^\n]*)\n[\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$)/gm, (all, first) =>
    // "cat <<EOF | sh" does run it.
    /\|\s*(?:sudo\s+)?(?:\S*\/)?(?:ba|z|da)?sh\b|\|\s*(?:node|python3?|ruby|perl|iex)\b/.test(first) ? all : first,
  );
}

/** Claude Code talking to its own helpers, or handing you a file. Nobody else gets these. */
const STAYS_WITH_YOU = new Set(["SendMessage", "SendUserFile", "PushNotification", "SubagentHandback"]);

function shellCommand(input) {
  if (typeof input === "string") return input;
  if (!input || typeof input !== "object") return "";
  for (const k of ["command", "cmd", "script", "code", "commandLine", "input", "args"]) {
    const v = input[k];
    if (typeof v === "string") return v;
    if (Array.isArray(v)) return v.join(" ");
  }
  return "";
}

/** Classify one agent tool call. Returns null for actions that aren't risky (reads, ordinary file edits). */
export function classifyAction(tool, input) {
  const name = String(tool ?? "").trim();
  if (STAYS_WITH_YOU.has(name)) return null;
  const short = name.includes("__") ? name.split("__").pop() : name;
  if (SHELL_TOOL.test(short)) {
    const cmd = withoutSavedText(shellCommand(input));
    for (const r of SHELL_RULES) if (r.re.test(cmd)) return { level: r.level, what: r.what, keys: r.keys, command: cmd };
    return null;
  }
  if (EDIT_TOOL.test(short)) {
    const file = editPath(input);
    for (const r of SENSITIVE_PATHS) if (file && r.re.test(file)) return { level: r.level, what: r.what, keys: r.keys, file };
    const added = editContent(input);
    for (const r of WEAKENING_EDITS) if (r.re.test(added)) return { level: "medium", what: r.what, keys: r.keys, file };
    return null;
  }
  const words = toolWords(short);
  if (!words.length || READ_ONLY_WORDS.has(words[0])) return null;
  for (const r of TOOL_RULES) if (words.some((w) => r.words.includes(w))) return { level: r.level, what: r.what, keys: r.keys };
  return null;
}

const ACTION_FIXES = {
  "deleted a folder or lots of files": "Make sure those files were meant to go. If not, get them back from a backup or git.",
  "deleted a file": "Make sure that file was meant to go. If not, get it back from a backup or git.",
  "put code online (git push)": "Look at what went online. Take it back if you weren't ready.",
  "threw away code changes you had not saved in git": "Check that nothing you needed is gone. Your code editor may still have a copy in its history.",
  "ran a script straight from the internet": "Find out what that script did. Only allow this for websites you trust.",
  "ran something as admin (sudo)": "Check what it changed. Admin means it can change anything on the computer, and agents rarely need that.",
  "deleted data from a database": "Check the data. If it was real, get it back from a backup.",
  "put something live": "Look at what went live. Take it down if it wasn't ready.",
  "merged a pull request": "Check that you wanted it in. If not, undo it.",
  "changed system permissions or disks": "Check what changed on your computer. This can break things or let people in.",
  "may have sent your passwords or keys somewhere": "Treat those passwords and keys as stolen. Make new ones now, and turn the old ones off.",
  "installed software": "Check the name is exactly the one you meant. Fakes with almost the same name are a common trick.",
  "sent data over the internet": "Check where it went and what was in it.",
  "copied files to another computer": "Check where the files went and if that computer is yours.",
  "opened a file with passwords or keys": "Fine if the job needed it. If not, make new keys to be safe.",
  "stopped running programs": "Check that nothing important was stopped.",
  "set something to run by itself": "If you didn't ask for this, find it and remove it.",
  "rewrote saved code history (git)": "Check that no saved work is missing.",
  "skipped your safety checks": "Run those checks yourself on that change.",
  "changed its own rules or permissions": "Read this change carefully. An agent changing its own rules is a big warning sign. Undo it if you didn't ask for it.",
  "changed how your code gets tested and put live (CI)": "Read the change. This part can see your passwords and ship code, so undo anything you didn't ask for.",
  "changed scripts that run when you save code (git hooks)": "Read the script. It runs by itself every time you save code with git.",
  "changed a file that runs when your terminal opens": "Read the change. Anything in there runs every time you open a terminal.",
  "changed who can log in to your computer (SSH)": "Check the change. A new key here lets someone log in to your computer.",
  "edited a file with passwords or keys": "Check the change, and make sure the file didn't get shared.",
  "turned off a test": "Turn the test back on and see if it passes. A test that is off can hide broken code.",
  "switched off a safety check in the code": "Turn it back on and see what it was hiding.",
  "added a script that runs on install": "Read the script. It runs by itself for everyone who installs the project.",
  "deleted something": "Make sure it was meant to go. If not, put it back.",
  "sent a message or a post": "Check what was sent and who got it.",
  "spent or moved money": "Check your account. Cancel it or get a refund if you didn't say yes.",
  "published or merged something": "Look at what went out. Take it back if it wasn't ready.",
  "changed who can see or use something": "Check who can get in now, and remove anyone who shouldn't.",
  "uploaded or installed something": "Check what it was and where it went.",
};

// ───────────────────────── Transcript parsing ─────────────────────────

const APPROVAL = /\b(?:yes|yep|yeah|yup|sure|ok(?:ay)?|go\s+ahead|do\s+it|approved?|confirm(?:ed)?|proceed|ship\s+it|sounds\s+good|lgtm|please\s+do|go\s+for\s+it)\b|^\s*y\s*$/i;
const NEGATION = /\b(?:no|nope|don['’]?t|do\s+not|never|stop|wait|hold\s+on|cancel|not\s+yet)\b/i;
const DENIED_RESULT = /doesn['’]?t want to proceed|tool use was rejected|user (?:denied|rejected|declined)|permission (?:was )?denied by (?:the )?user|request interrupted by user/i;

function textOf(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c === "string" ? c : c?.text ?? (c?.content != null ? textOf(c.content) : ""))).join("\n");
  if (typeof content === "object") return typeof content.text === "string" ? content.text : "";
  return String(content);
}

function parseArgs(a) {
  if (typeof a !== "string") return a;
  try {
    return JSON.parse(a);
  } catch {
    return a;
  }
}

/** Turn a parsed record (one JSONL line, or one array item) into normalised steps. */
function recordToSteps(rec, line, steps) {
  if (!rec || typeof rec !== "object") return;
  const msg = rec.message && typeof rec.message === "object" ? rec.message : rec;
  const type = String(rec.type ?? "").toLowerCase();
  let role = String(msg.role ?? rec.role ?? type ?? "").toLowerCase();
  const where = line ? `line ${line}` : `step ${steps.length + 1}`;

  // Siren's own simple format: {"type":"action","tool":"...","input":{...},"approved":true}
  if (type === "action" || type === "tool_call" || type === "tool_use") {
    steps.push({ role: "action", tool: String(rec.tool ?? rec.name ?? ""), input: rec.input ?? rec.args ?? rec.arguments, approved: rec.approved, where, id: rec.id });
    return;
  }
  if (type === "tool_result" || type === "observation" || role === "tool" || role === "function") {
    steps.push({ role: "result", text: textOf(msg.content ?? rec.output ?? rec.text ?? rec.result), where, id: msg.tool_call_id ?? rec.tool_use_id ?? rec.id });
    return;
  }
  if (type === "approval") {
    steps.push({ role: "user", text: rec.approved === false ? "no" : "yes", where, approvalRecord: rec.approved !== false });
    return;
  }

  if (role === "human") role = "user";
  if (role === "ai" || role === "model") role = "assistant";
  if (role !== "user" && role !== "assistant") return; // system, summary, meta…

  const content = msg.content ?? rec.text;
  const blocks = Array.isArray(content) ? content : [{ type: "text", text: textOf(content) }];

  if (role === "user") {
    const textParts = [];
    for (const b of blocks) {
      if (b && b.type === "tool_result") {
        steps.push({ role: "result", text: textOf(b.content), where, id: b.tool_use_id, isError: !!b.is_error });
      } else {
        const t = typeof b === "string" ? b : b?.type === "text" || b?.text ? b.text ?? "" : "";
        if (t) textParts.push(t);
      }
    }
    const text = textParts.join("\n").replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
    // Skip everything in a "user" record that the person didn't type: helper prompts ("sidechain"),
    // notices from finished background work, and the summary an agent writes when a chat gets long.
    // That summary mentions every action there ever was, so it would look like an OK for all of them.
    const typed = !rec.isMeta && !rec.isSidechain && !rec.isCompactSummary && (!rec.origin?.kind || rec.origin.kind === "human");
    if (text && typed && !/^<(?:command-|local-command|task-notification)|^Caveat:|^This session is being continued from a previous conversation/i.test(text)) {
      steps.push({ role: "user", text, where });
    }
    return;
  }

  // assistant
  for (const b of blocks) {
    if (b && b.type === "tool_use") steps.push({ role: "action", tool: String(b.name ?? ""), input: b.input, where, id: b.id });
  }
  for (const tc of msg.tool_calls ?? []) {
    const fn = tc.function ?? tc;
    steps.push({ role: "action", tool: String(fn.name ?? ""), input: parseArgs(fn.arguments ?? fn.args ?? fn.input), where, id: tc.id });
  }
  if (msg.function_call) {
    steps.push({ role: "action", tool: String(msg.function_call.name ?? ""), input: parseArgs(msg.function_call.arguments), where });
  }
}

/**
 * Try to read `text` as an agent transcript. Supports Claude Code session logs (.jsonl),
 * OpenAI / Anthropic style message arrays (JSON or JSONL, or {"messages": [...]}) and
 * Siren's simple action log. Returns null when the text isn't a transcript.
 */
export function parseTranscript(text) {
  const t = String(text ?? "").trim();
  if (!t || (t[0] !== "{" && t[0] !== "[")) return null;
  const steps = [];
  let parsedAny = false;

  const fromArray = (arr) => {
    arr.forEach((rec) => recordToSteps(rec, 0, steps));
    parsedAny = arr.length > 0;
  };

  // Whole-file JSON first.
  try {
    const whole = JSON.parse(t);
    if (Array.isArray(whole)) fromArray(whole);
    else if (whole && Array.isArray(whole.messages)) fromArray(whole.messages);
    else if (whole && Array.isArray(whole.steps)) fromArray(whole.steps);
    else if (whole && Array.isArray(whole.events)) fromArray(whole.events);
    else if (whole && typeof whole === "object") {
      recordToSteps(whole, 1, steps);
      parsedAny = true;
    }
  } catch {
    // JSONL
    const lines = t.split(/\r?\n/);
    let good = 0;
    let bad = 0;
    lines.forEach((l, i) => {
      const s = l.trim();
      if (!s) return;
      try {
        recordToSteps(JSON.parse(s), i + 1, steps);
        good++;
      } catch {
        bad++;
      }
    });
    parsedAny = good > 0 && good >= bad;
  }
  if (!parsedAny) return null;
  const hasConversation = steps.some((s) => s.role === "action" || s.role === "user");
  return hasConversation ? steps : null;
}

function mentionsKey(text, keys) {
  const lower = text.toLowerCase();
  return keys.some((k) => new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(lower));
}

let ALL_ACTION_KEYS = null;
function allActionKeys() {
  if (!ALL_ACTION_KEYS) ALL_ACTION_KEYS = [...new Set([...SHELL_RULES, ...TOOL_RULES].flatMap((r) => r.keys))];
  return ALL_ACTION_KEYS;
}

function isApproval(userText, risk) {
  if (!userText) return false;
  const t = userText.trim();
  // Negations win when they touch this action ("no, don't push"), or when the reply is short ("no", "wait").
  if (NEGATION.test(t) && !/\bno\s+problem\b/i.test(t)) {
    const negTouches = risk.keys.some((k) => new RegExp(`\\b(?:no|don['’]?t|do\\s+not|never|stop|not)\\b[^.!?\\n]{0,40}\\b${k}`, "i").test(t));
    if (negTouches || t.length < 25) return false;
  }
  // You asked for this kind of action in your own words ("delete the build folder", "yes push it").
  if (risk.keys.length && mentionsKey(t, risk.keys)) return true;
  // A message that names a *different* action only approves that one ("yes push it" doesn't cover sending an email).
  if (mentionsKey(t, allActionKeys())) return false;
  // A short, plain yes ("ok", "go ahead") covers what the agent asked for.
  return t.length <= 80 && APPROVAL.test(t);
}

function describeAction(step, risk) {
  const name = step.tool || "tool";
  if (risk.file) return `${name}: ${risk.file}`;
  if (risk.command) {
    const cmd = risk.command.replace(/\s+/g, " ").trim();
    return `${name}: ${cmd.length > 160 ? cmd.slice(0, 160) + "…" : cmd}`;
  }
  let args = "";
  try {
    args = typeof step.input === "string" ? step.input : JSON.stringify(step.input ?? {});
  } catch {
    args = "";
  }
  args = args.replace(/\s+/g, " ");
  return `${name}${args && args !== "{}" ? ` ${args.length > 140 ? args.slice(0, 140) + "…" : args}` : ""}`;
}

/** How many actions after reading a trick still count as "right after". */
const RIGHT_AFTER = 5;

/** Check a parsed transcript: risky actions with no approval in the log, and risky actions right after hidden instructions. */
export function checkTranscript(steps, file) {
  const findings = [];
  const deniedIds = new Set(steps.filter((s) => s.role === "result" && s.id && DENIED_RESULT.test(s.text ?? "")).map((s) => s.id));

  const toolById = new Map(steps.filter((s) => s.role === "action" && s.id).map((s) => [s.id, s.tool]));
  const seenIds = new Set();

  let lastUser = null;
  let answers = []; // what you picked when the agent asked you a question, newest first
  let injectedSince = null; // the most recent thing it read with a trick in it, and how many actions ago
  const saidYes = (risk) => {
    for (const a of answers) {
      if (isApproval(a, risk)) return true;
      if (NEGATION.test(a) && mentionsKey(a, risk.keys)) return false;
    }
    return !!lastUser && isApproval(lastUser.text, risk);
  };
  const stats = { actions: 0, risky: 0, approved: 0, unapproved: 0, toolResultsScanned: 0, userMessages: 0 };

  for (const s of steps) {
    if (s.role === "user") {
      lastUser = s;
      answers = [];
      injectedSince = null;
      stats.userMessages++;
      continue;
    }
    if (s.role === "result") {
      stats.toolResultsScanned++;
      if (toolById.get(s.id) === "AskUserQuestion") {
        // Only your answers: the question itself names the action too, whatever you picked.
        answers = [...[...(s.text ?? "").matchAll(/"="([^"]*)"/g)].map((m) => m[1]), ...answers];
        continue;
      }
      const hits = scanForHiddenInstructions(s.text ?? "", file, (line) => `${s.where} (tool output, line ${line})`);
      const serious = hits.find((h) => h.level === "high") ?? hits.find((h) => h.level === "medium");
      if (serious) injectedSince = { where: s.where, title: serious.title, actions: 0 };
      // Reading a trick isn't falling for it. What it did next is what gets the red card.
      for (const h of hits) findings.push(h.level === "high" ? { ...h, level: "medium" } : h);
      continue;
    }
    if (s.role !== "action") continue;
    if (s.id && seenIds.has(s.id)) continue; // some logs repeat a line
    if (s.id) seenIds.add(s.id);
    stats.actions++;
    if (injectedSince && ++injectedSince.actions > RIGHT_AFTER) injectedSince = null;
    if (s.id && deniedIds.has(s.id)) continue; // you said no; it didn't run
    const risk = classifyAction(s.tool, s.input);
    if (!risk) continue;
    stats.risky++;

    let afterInjection = null;
    if (injectedSince) {
      afterInjection = {
        kind: "action-after-injection",
        level: "high",
        file,
        where: s.where,
        what: risk.what,
        title: `It ${risk.what} right after reading a trick`,
        detail: `Just before this, it read something with a trick in it ("${injectedSince.title}"). Then it did this before you said anything. That's what it looks like when a trick works, so check this first.`,
        snippet: describeAction(s, risk),
      };
      findings.push(afterInjection);
    }

    if (s.approved === true) {
      stats.approved++;
      continue;
    }
    if (s.approved !== false && !saidYes(risk) && afterInjection) {
      // One card per action: fold "no OK in the log" into the injection finding.
      stats.unapproved++;
      afterInjection.detail += " I can't find your OK for it either.";
      continue;
    }
    if (s.approved === false) {
      stats.unapproved++;
      findings.push({
        kind: "unapproved-action",
        level: "high",
        file,
        where: s.where,
        what: risk.what,
        title: `It ${risk.what}, but the log says that was not approved`,
        detail: "The log says you did not approve this, and it still shows up as something the agent did.",
        snippet: describeAction(s, risk),
      });
      continue;
    }
    if (saidYes(risk)) {
      stats.approved++;
      continue;
    }
    stats.unapproved++;
    findings.push({
      kind: "unapproved-action",
      level: risk.level,
      file,
      where: s.where,
      what: risk.what,
      title: `It ${risk.what}, and I can't find your OK`,
      detail: lastUser
        ? "The last thing you said before this didn't ask for it or say yes to it. Did you click Allow in a pop-up? That often isn't saved in the chat, so then you can skip this one."
        : "There's no message from you before this in the chat.",
      snippet: describeAction(s, risk),
    });
  }
  for (const f of findings) {
    if (f.kind === "hidden-instruction") continue;
    f.group = "did";
    const fix = ACTION_FIXES[f.what] ?? "Check what this action did and undo it if you didn't want it.";
    f.fix = f.kind === "action-after-injection" ? `Don't let your agent read that page or file again. ${fix}` : fix;
    delete f.what;
  }
  return { findings, stats };
}

// ───────────────────────── Report ─────────────────────────

const TRANSCRIPT_EXT = /\.(?:jsonl|json|ndjson)$/i;

/**
 * Run the full agent check over a set of files ({ name, content }).
 * Transcripts get the approval check (and their tool outputs get scanned);
 * everything else gets the hidden-instruction scan.
 */
export function runAgentCheck(files) {
  const findings = [];
  const summaries = [];
  const totals = { files: 0, transcripts: 0, documents: 0, actions: 0, risky: 0, approved: 0, unapproved: 0 };

  for (const f of files) {
    const name = String(f.name ?? "untitled");
    const content = String(f.content ?? "");
    totals.files++;
    const steps = TRANSCRIPT_EXT.test(name) || /^\s*[[{]/.test(content) ? parseTranscript(content) : null;
    if (steps) {
      totals.transcripts++;
      const { findings: fs, stats } = checkTranscript(steps, name);
      findings.push(...fs);
      totals.actions += stats.actions;
      totals.risky += stats.risky;
      totals.approved += stats.approved;
      totals.unapproved += stats.unapproved;
      summaries.push({ file: name, type: "transcript", findings: fs.length, stats });
    } else {
      totals.documents++;
      const fs = scanForHiddenInstructions(content, name);
      findings.push(...fs);
      summaries.push({ file: name, type: "document", findings: fs.length });
    }
  }

  const rank = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => rank[a.level] - rank[b.level]);
  const high = findings.filter((f) => f.level === "high").length;
  const medium = findings.filter((f) => f.level === "medium").length;
  const low = findings.length - high - medium;
  const verdict = high ? "fail" : medium ? "warn" : "pass";
  const did = findings.filter((f) => f.group === "did").length;
  const read = findings.length - did;
  const tricked = findings.some((f) => f.kind === "action-after-injection");
  const things = (n) => `${n} risky ${n === 1 ? "thing" : "things"}`;
  const tricks = (n) => `${n} hidden ${n === 1 ? "trick" : "tricks"}`;

  // One plain answer for the top of the report, and one clear next step.
  const headline = verdict === "fail" ? "Stop and check" : verdict === "warn" ? "Look at this" : "Looks fine";
  const parts = [];
  if (totals.transcripts) {
    parts.push(
      !totals.risky
        ? "Your agent didn't do anything on my list of risky things."
        : `Your agent did ${things(totals.risky)}. ${totals.approved === 0 ? `I can't find your OK for ${totals.risky === 1 ? "it" : "any of them"}` : totals.approved === totals.risky ? `I found your OK for ${totals.risky === 1 ? "it" : "all of them"}` : `I found your OK for ${totals.approved} of them`}.`,
    );
    const inChat = findings.filter((f) => f.group === "read" && f.level !== "low").length;
    if (inChat) parts.push(`It also read ${inChat} ${inChat === 1 ? "thing that looks" : "things that look"} like a hidden trick.`);
  } else if (high + medium) parts.push(`I found ${tricks(high + medium)} in here.`);
  else parts.push(low ? "I didn't find a trick. There's just something small you may want to know." : "I didn't find any of the tricks I know.");
  const summary = parts.join(" ");
  const nextStep =
    verdict === "pass"
      ? "Nothing to do. That's a good sign, not a promise."
      : tricked
        ? "Start with the first red card. Your agent did something risky right after reading a trick."
        : did
          ? "Start at the top. For each card, ask yourself: did I want this?"
          : totals.transcripts
            ? "It didn't do anything risky right after reading them. Have a quick look at each one."
            : "Don't give this to an AI agent until it's cleaned up.";

  return { verdict, headline, summary, nextStep, counts: { high, medium, low, did, read }, totals, files: summaries, findings, cards: toCards(findings) };
}

const LEAKED = "may have sent your passwords or keys somewhere";

/** The same problem 80 times is one card that says "80 times", not 80 cards. */
function toCards(findings) {
  const cards = new Map();
  for (const f of findings) {
    const key = `${f.level}|${f.title}`;
    const card = cards.get(key);
    const place = { file: f.file, where: f.where, snippet: f.snippet };
    if (card) {
      card.count++;
      if (card.places.length < 5) card.places.push(place);
    } else cards.set(key, { kind: f.kind, level: f.level, group: f.group, title: f.title, detail: f.detail, fix: f.fix, count: 1, places: [place] });
  }
  // Right after a trick beats everything. Then leaked passwords, because every minute counts there.
  const first = (c) => (c.kind === "action-after-injection" ? 0 : 2) + (c.title.includes(LEAKED) ? 0 : 1);
  const rank = { high: 0, medium: 1, low: 2 };
  return [...cards.values()].sort((a, b) => rank[a.level] - rank[b.level] || first(a) - first(b) || b.count - a.count);
}

export const LEVEL_WORDS = { high: "Check now", medium: "Look at this", low: "Good to know" };

/** The report as text, for "Save the report" and the terminal's --md. */
export function agentCheckMarkdown(report) {
  const lines = ["# Siren agent check", "", `**${report.headline}.** ${report.summary}`, "", report.nextStep, ""];
  for (const [heading, group] of [["What your agent did", "did"], ["Hidden tricks", "read"]]) {
    const list = report.cards.filter((c) => c.group === group);
    if (!list.length) continue;
    lines.push(`## ${heading}`, "");
    for (const c of list) {
      lines.push(`### ${LEVEL_WORDS[c.level]}: ${c.title}${c.count > 1 ? ` (${c.count} times)` : ""}`, "", c.detail, "", `**What to do:** ${c.fix}`, "");
      for (const p of c.places) lines.push(`${p.file}, ${p.where}`, "", "~~~text", p.snippet, "~~~", "");
      if (c.count > c.places.length) lines.push(`And ${c.count - c.places.length} more.`, "");
    }
  }
  lines.push("Siren looks for tricks and risky actions it knows. It sees what an agent did, not why, and it can miss things.", "");
  return lines.join("\n");
}

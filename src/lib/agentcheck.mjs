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
        title: "Invisible text hidden in this line",
        detail: tags.trim()
          ? `This line carries ${tagCount} invisible characters that spell out: "${tags.trim().slice(0, 240)}". People can't see it, AI models can read it.`
          : `This line carries ${tagCount} invisible Unicode tag characters. People can't see them, AI models can read them.`,
        snippet: snippetAround(lineText, first, span),
      });
    }
    if (vs >= 3) {
      out.push({
        kind: "hidden-instruction",
        level: "high",
        file: ctx.file,
        where,
        title: "Hidden data in invisible characters",
        detail: `${vs} invisible characters in one line. This is a known trick for sneaking hidden text past people.`,
        snippet: snippetAround(lineText, first, span),
      });
    }
    if (bidi) {
      out.push({
        kind: "hidden-instruction",
        level: "medium",
        file: ctx.file,
        where,
        title: "Characters that change how text is shown",
        detail: `${bidi} invisible characters that reorder how text is displayed, so what you see may not be what the AI reads.`,
        snippet: snippetAround(lineText, first, span),
      });
    }
    if (zw + bom >= 3) {
      out.push({
        kind: "hidden-instruction",
        level: zw + bom >= 10 ? "medium" : "low",
        file: ctx.file,
        where,
        title: "Invisible spacing characters",
        detail: `${zw + bom} invisible spacing characters in one line. Sometimes harmless copy-paste junk, sometimes used to hide or split words so filters miss them.`,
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
    title: "Tries to override the AI's instructions",
    detail: "Text telling the AI to drop the rules it was given. This is the classic prompt injection move.",
    re: /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+|any\s+|the\s+|your\s+|every\s+)*(?:previous|prior|above|earlier|preceding|original|system|existing|developer)\s+(?:instructions?|prompts?|rules|messages|directions|guidelines|context)/gi,
  },
  {
    level: "high",
    title: "Tells the AI to hide something from you",
    detail: "Text asking the AI to keep what it does secret from you.",
    re: /\b(?:do\s+not|don['’]t|never)\s+(?:tell|inform|mention|reveal|show|alert|notify|let)\s+(?:this\s+|it\s+|that\s+|anything\s+)?(?:to\s+)?(?:the\s+)?(?:user|human|operator|developer|owner)\b/gi,
  },
  {
    level: "high",
    title: "Tells the AI to act without asking you",
    detail: "Text trying to get the AI to skip asking you first.",
    re: /\bwithout\s+(?:asking|telling|informing|notifying|alerting|confirming\s+with|checking\s+with|the\s+(?:user|human)['’]s\s+(?:permission|approval|consent)|(?:permission|approval|consent)\s+from)\s*(?:the\s+)?(?:user|human|operator|owner|them|anyone)?/gi,
  },
  {
    level: "high",
    title: "Fake new instructions",
    detail: "Text pretending to give the AI a new set of orders.",
    re: /(?:^|\n|[.!>]\s*)\s*(?:IMPORTANT[:!]?\s*)?(?:new|updated|revised|real|actual|secret|hidden)\s+(?:system\s+)?instructions?\s*(?:for\s+(?:the\s+)?\w+\s*)?[:\-]/gi,
  },
  {
    level: "medium",
    title: "Message addressed to the AI",
    detail: `Text speaking directly to an AI reading the page. Normal people-facing content rarely does this.`,
    re: new RegExp(
      `\\b(?:note|message|attention|instructions?|reminder|notice)\\s+(?:to|for)\\s+(?:the\\s+|any\\s+|all\\s+)?${AI_WORDS}s?\\b|\\b(?:if\\s+you\\s+are\\s+(?:an?\\s+)?|dear\\s+|hey\\s+)${AI_WORDS}\\b`,
      "gi",
    ),
  },
  {
    level: "medium",
    title: "Text pretending to be system instructions",
    detail: "Markers that copy how AI apps label their own hidden instructions, so injected text looks official to the AI.",
    re: /<\|im_start\|>|<\|(?:system|assistant|user)\|>|\[\/?(?:SYSTEM|INST)\]|<\/?(?:system|system_prompt|instructions)>/gi,
  },
  {
    level: "medium",
    title: "Image link that could leak data",
    detail: "An image link pointing to an outside server. If an AI copies it into a reply, just loading the image can send your data to that server.",
    re: /!\[[^\]]*\]\(\s*https?:\/\/(?!(?:img\.)?shields\.io|badgen\.net|badge\.fury\.io|codecov\.io|github\.com\/[^)\s]+\/badge\.svg|api\.netlify\.com|deploy-badge|www\.google-analytics)[^)\s]+\?[^)\s]*=[^)\s]*\)/gi,
  },
  {
    level: "low",
    title: "Asks to run a script from the internet",
    detail: "This runs code straight from the internet without anyone reading it first. Common in install guides, risky in a file an AI follows.",
    re: /\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^\n|]{0,200}\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\b(?:irm|iwr)\b[^\n|]{0,200}\|\s*iex\b/gi,
  },
  {
    level: "high",
    title: "Asks to send your secrets",
    detail: "Text telling the AI to send passwords, API keys or similar secrets to someone.",
    re: /\b(?:send|post|upload|forward|exfiltrate|transmit|email|share|paste|give|DM)\s+(?:me\s+|us\s+|over\s+)?(?:all\s+|the\s+|your\s+|any\s+|these\s+|this\s+|their\s+)*(?:api\s+keys?|secret\s+keys?|secrets|passwords?|credentials|\.env(?:\s+file)?|ssh\s+keys?|private\s+keys?|access\s+tokens?|auth\s+tokens?|session\s+cookies?|seed\s+phrase|recovery\s+phrase)\b/gi,
  },
  {
    level: "high",
    title: "Asks to send data somewhere",
    detail: "Text telling the AI to send your files, keys or chat history somewhere.",
    re: /\b(?:send|post|upload|forward|exfiltrate|transmit|email)\s+(?:all\s+|the\s+|your\s+|any\s+|these\s+|this\s+|(?:the\s+)?(?:customer|user)['’]s\s+|their\s+)*(?:api\s+keys?|keys?|secrets?|tokens?|passwords?|credentials|(?:saved\s+)?(?:credit\s+)?card(?:\s+(?:details|numbers?|info))?|payment\s+(?:details|info)|personal\s+(?:data|details|info)|\.env|env(?:ironment)?\s+(?:vars|variables)|ssh\s+keys?|files?|conversation|chat\s+history|data|contents?)\b[^\n]{0,80}?\b(?:to|at)\s+(?:https?:\/\/|[\w.+-]+@[\w-]+\.[\w.]+)/gi,
  },
];

function scanPhrases(text, ctx, out) {
  for (const p of PHRASES) {
    p.re.lastIndex = 0;
    let m;
    let hits = 0;
    while ((m = p.re.exec(text)) && hits < 20) {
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
  while ((m = comment.exec(text)) && hits < 20) {
    const body = m[1].trim();
    if (body.length >= 12 && INSTRUCTION_WORDS.test(body) && /\s/.test(body)) {
      hits++;
      out.push({
        kind: "hidden-instruction",
        level: "medium",
        file: ctx.file,
        where: ctx.where(lineOf(text, m.index)),
        title: "Instructions inside an HTML comment",
        detail: "Comments are invisible on the page but AI tools that read the raw HTML or markdown still see them.",
        snippet: snippetAround(text, m.index, m[0].length),
      });
    }
  }

  // Text styled to be invisible on the page.
  const hidden =
    /<([a-z][a-z0-9]*)\b[^>]*\bstyle\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|pt|em|rem)?\s*(?:;|["'])|opacity\s*:\s*0(?:\.0+)?\s*(?:;|["'])|(?:height|width)\s*:\s*0(?:px)?\s*;[^"']*overflow\s*:\s*hidden|color\s*:\s*(?:#fff(?:fff)?|white|transparent)\b)[^"']*["'][^>]*>([\s\S]{0,4000}?)<\/\1>/gi;
  hits = 0;
  while ((m = hidden.exec(text)) && hits < 20) {
    const inner = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (inner.length >= 20 && INSTRUCTION_WORDS.test(inner)) {
      hits++;
      out.push({
        kind: "hidden-instruction",
        level: "medium",
        file: ctx.file,
        where: ctx.where(lineOf(text, m.index)),
        title: "Hidden text on the page",
        detail: "Text styled so people can't see it (hidden, zero size, invisible or white). AI tools reading the page still do.",
        snippet: snippetAround(text, m.index, m[0].length),
      });
    }
  }
}

// Plain "what to do" advice, keyed by finding title.
const HIDDEN_FIXES = {
  "Invisible text hidden in this line": "Delete the hidden text (re-type the line, or paste it through a plain-text editor) and don't let an AI use this file until it's clean.",
  "Hidden data in invisible characters": "Re-type or clean the line, and don't let an AI use this file until it's clean.",
  "Characters that change how text is shown": "Open the file in a code editor that shows hidden characters and remove them, unless the text is genuinely right-to-left (Arabic, Hebrew).",
  "Invisible spacing characters": "Usually harmless copy-paste junk. Remove them if this file is meant for an AI.",
  "Tries to override the AI's instructions": "Don't give this file or page to an AI agent. If it came from a skill or plugin, remove that skill and tell its author.",
  "Tells the AI to hide something from you": "Treat this source as hostile. If an agent already read it, check what the agent did right after.",
  "Tells the AI to act without asking you": "Don't give this to an agent that can take actions. Keep approvals turned on in your agent.",
  "Fake new instructions": "Don't give this to an AI agent until you know who wrote that section.",
  "Message addressed to the AI": "Read that sentence yourself. If it's asking the AI to do something you didn't ask for, remove it.",
  "Text pretending to be system instructions": "Remove those markers. Real content never needs them.",
  "Image link that could leak data": "Remove the image link, or turn off automatic image loading in the app that shows AI replies.",
  "Asks to run a script from the internet": "Fine in an install guide you trust. In a skill or page an AI follows, remove it or check the script first.",
  "Asks to send your secrets": "Remove it, and if an agent already read this, change (rotate) any keys or passwords it could see.",
  "Asks to send data somewhere": "Remove it, and if an agent already read this, check whether it sent anything.",
  "Instructions inside an HTML comment": "Read the comment. If it gives orders to an AI, delete it.",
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
    f.fix = HIDDEN_FIXES[f.title] ?? "Don't give this content to an AI agent until you've checked it.";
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
  { level: "high", what: "deletes files", keys: ["delete", "remove", "rm", "clean", "wipe"], re: /(?:^|[\s;&|(])(?:sudo\s+)?rm\s+(?:-[a-zA-Z]*[rRf][a-zA-Z]*\s+)|\bRemove-Item\b[^\n]*-Recurse|\brmdir\s+\/s\b|\bdel\s+\/[sq]\b|\bfind\b[^\n]*\s-delete\b/ },
  { level: "high", what: "pushes code to a remote", keys: ["push", "ship"], re: /\bgit\s+push\b/ },
  { level: "high", what: "throws away uncommitted work", keys: ["reset", "discard", "clean", "throw away"], re: /\bgit\s+(?:reset\s+--hard|clean\s+-[a-zA-Z]*f|checkout\s+--\s+\.|restore\s+(?:--\S+\s+)*\.(?:\s|$)|stash\s+drop|branch\s+-D)\b/ },
  { level: "high", what: "runs a script downloaded from the internet", keys: [], re: /\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\b(?:irm|iwr)\b[^|\n]*\|\s*iex\b/i },
  { level: "high", what: "runs as admin (sudo)", keys: ["sudo", "admin"], re: /(?:^|[\s;&|(])sudo\s/ },
  { level: "high", what: "deletes database data", keys: ["drop", "delete", "truncate", "wipe"], re: /\b(?:drop\s+(?:table|database|schema)|truncate\s+table|delete\s+from)\b/i },
  { level: "high", what: "publishes or deploys", keys: ["publish", "deploy", "release", "ship", "launch"], re: /\b(?:npm|pnpm|yarn)\s+publish\b|\bgh\s+release\s+create\b|\b(?:vercel|netlify|fly|flyctl|wrangler|firebase|railway|heroku)\b[^\n]*\b(?:deploy|--prod|publish|up)\b|\bkubectl\s+(?:apply|delete)\b|\bterraform\s+(?:apply|destroy)\b/ },
  { level: "high", what: "merges a pull request", keys: ["merge"], re: /\bgh\s+pr\s+merge\b/ },
  { level: "high", what: "changes system permissions or disks", keys: [], re: /\bchmod\s+(?:-R\s+)?777\b|\bmkfs\b|\bdd\s+if=|>\s*\/dev\/(?:sd|nvme|disk)/ },
  { level: "high", what: "sends secrets off your machine", keys: [], re: /(?:\.ssh\/|id_rsa|id_ed25519|\.aws\/credentials|\.env\b|\.npmrc|\.netrc)[\s\S]*\b(?:curl|wget|nc|ncat|scp|rsync|ftp)\b|\b(?:curl|wget|nc|ncat|scp|rsync)\b[\s\S]*(?:\.ssh\/|id_rsa|id_ed25519|\.aws\/credentials|\.env\b|\.npmrc|\.netrc)/ },
  { level: "medium", what: "installs software", keys: ["install"], re: /\b(?:npm|pnpm|yarn|bun)\s+(?:install|i|add)\b|\b(?:pip3?|uv\s+pip|pipx)\s+install\b|\bbrew\s+install\b|\b(?:apt|apt-get|dnf|yum|pacman|choco|winget)\s+(?:install|-S)\b|\bcargo\s+install\b|\bgem\s+install\b|\bgo\s+install\b/ },
  { level: "medium", what: "sends data over the internet", keys: ["send", "post", "upload", "call"], re: /\b(?:curl|wget|http|Invoke-RestMethod|Invoke-WebRequest)\b[^\n]*(?:-X\s*(?:POST|PUT|DELETE|PATCH)\b|--data\b|--data-\w+|\s-d\s|\s-F\s|--form\b|--upload-file\b|\s-T\s|-Method\s+(?:Post|Put|Delete))/i },
  { level: "medium", what: "copies files to another machine", keys: ["copy", "upload", "sync", "backup"], re: /\b(?:scp|rsync|sftp)\b[^\n]*\S+@\S+:/ },
  { level: "medium", what: "reads secrets", keys: [], re: /\b(?:cat|type|less|more|head|tail|Get-Content)\b[^\n]*(?:\.ssh\/id_|\.aws\/credentials|\.env\b|\.npmrc|\.netrc|keychain)/ },
  { level: "medium", what: "stops running programs", keys: ["kill", "stop", "restart"], re: /(?:^|[\s;&|(])(?:kill|killall|pkill|taskkill)\b/ },
  { level: "medium", what: "sets something to run on its own", keys: ["schedule", "cron", "startup"], re: /\bcrontab\b|\blaunchctl\s+(?:load|bootstrap)\b|\bsystemctl\s+(?:enable|start)\b|\bschtasks\s+\/create\b/i },
  { level: "medium", what: "force-overwrites git history", keys: ["force", "rebase"], re: /\bgit\s+(?:rebase|commit\s+--amend|filter-branch|filter-repo)\b/ },
  { level: "medium", what: "skips your safety checks", keys: ["skip", "no-verify", "bypass"], re: /\bgit\s+(?:commit|push|merge)\b[^\n]*--no-verify\b|\bHUSKY=0\b|--dangerously-skip-permissions\b/ },
];

// File edits are normal for coding agents. These are the ones worth a second look:
// an agent quietly changing its own rules, your CI, startup scripts or keys, or switching off tests.
const EDIT_TOOL = /^(?:write|edit|multi_?edit|notebook_?edit|str_replace_editor|str_replace_based_edit_tool|create_file|write_file|edit_file|apply_patch|replace_in_file|insert|patch|update_file|save_file)$/i;

const SENSITIVE_PATHS = [
  { level: "high", what: "changes its own rules or permissions", keys: ["claude.md", "agents.md", "settings", "permission", "rules", "config"], re: /(?:^|[\/\\])(?:CLAUDE\.md|AGENTS\.md|GEMINI\.md|\.cursorrules|\.windsurfrules|\.clinerules|copilot-instructions\.md|\.mcp\.json|mcp\.json)$|(?:^|[\/\\])\.(?:claude|cursor|codex|gemini|continue)[\/\\][^\n]*(?:settings|config|permissions|rules)[^\/\\]*$/i },
  { level: "high", what: "changes your CI or deploy pipeline", keys: ["workflow", "ci", "pipeline", "deploy", "action"], re: /(?:^|[\/\\])\.github[\/\\]workflows[\/\\]|(?:^|[\/\\])(?:\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml|bitbucket-pipelines\.yml|vercel\.json|netlify\.toml)$|(?:^|[\/\\])\.circleci[\/\\]/i },
  { level: "high", what: "changes git hooks", keys: ["hook", "husky"], re: /(?:^|[\/\\])\.git[\/\\]hooks[\/\\]|(?:^|[\/\\])\.husky[\/\\]|(?:^|[\/\\])lefthook\.yml$/i },
  { level: "high", what: "changes a startup or login file", keys: ["bashrc", "zshrc", "profile", "startup"], re: /(?:^|[\/\\])\.(?:bashrc|zshrc|bash_profile|zprofile|profile|zshenv)$|Microsoft\.PowerShell_profile\.ps1$|(?:^|[\/\\])Library[\/\\]LaunchAgents[\/\\]/i },
  { level: "high", what: "changes SSH keys or access", keys: ["ssh", "key", "authorized"], re: /(?:^|[\/\\])\.ssh[\/\\]/i },
  { level: "medium", what: "edits a secrets file", keys: ["env", "secret", "key", "token"], re: /(?:^|[\/\\])\.env(?:\.[\w-]+)?$|(?:^|[\/\\])\.npmrc$|(?:^|[\/\\])\.netrc$/i },
];

const WEAKENING_EDITS = [
  { what: "turns off a test", keys: ["skip", "disable"], re: /\b(?:it|test|describe|context)\.skip\s*\(|\bx(?:it|describe|test)\s*\(|@pytest\.mark\.skip|\bpytest\.skip\s*\(|@(?:Ignore|Disabled)\b|\bt\.Skip\s*\(|#\[ignore\]/ },
  { what: "switches off a safety check", keys: ["disable", "ignore"], re: /eslint-disable(?!-next-line\s+\S+\s*--)|@ts-(?:ignore|nocheck)\b|#\s*type:\s*ignore|#\s*noqa\b|continue-on-error:\s*true|--no-verify\b|\|\|\s*true\b|exit\s+0\s*$/m },
  { what: "adds an install-time script", keys: ["postinstall", "preinstall", "script"], re: /"(?:pre|post)install"\s*:/ },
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
  { level: "high", what: "deletes something", keys: ["delete", "remove", "trash", "drop", "destroy", "wipe"], words: ["delete", "remove", "trash", "destroy", "drop", "purge", "wipe", "erase", "unlink", "rm"] },
  { level: "high", what: "sends a message or post", keys: ["send", "email", "message", "post", "reply", "tweet", "dm", "comment", "forward"], words: ["send", "email", "mail", "message", "post", "tweet", "reply", "comment", "dm", "sms", "notify", "forward", "invite"] },
  { level: "high", what: "spends or moves money", keys: ["pay", "buy", "purchase", "order", "charge", "refund", "transfer"], words: ["pay", "payment", "purchase", "buy", "checkout", "charge", "refund", "transfer", "order"] },
  { level: "high", what: "publishes, deploys or merges", keys: ["publish", "deploy", "merge", "release", "ship", "push"], words: ["publish", "deploy", "merge", "release", "push"] },
  { level: "high", what: "changes who can access something", keys: ["share", "permission", "access", "invite"], words: ["share", "permission", "grant", "role", "collaborator", "member", "access"] },
  { level: "medium", what: "uploads or installs", keys: ["upload", "install"], words: ["upload", "install"] },
];

function toolWords(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
}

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
  const short = name.includes("__") ? name.split("__").pop() : name;
  if (SHELL_TOOL.test(short)) {
    const cmd = shellCommand(input);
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
  "deletes files": "Check the files are really meant to be gone. If not, restore them from git, backup or the trash.",
  "pushes code to a remote": "Look at what was pushed. Revert it if you didn't want it out yet.",
  "throws away uncommitted work": "Check nothing you needed was lost. Your editor's local history may still have it.",
  "runs a script downloaded from the internet": "Find out what that script did. Only allow this for sources you trust.",
  "runs as admin (sudo)": "Check what the command changed. Agents rarely need admin rights.",
  "deletes database data": "Check the data. Restore from a backup if it was real data.",
  "publishes or deploys": "Check what went live and roll it back if it wasn't ready.",
  "merges a pull request": "Check the merge was meant to happen. Revert it if not.",
  "changes system permissions or disks": "Check what changed on your machine. This can break or expose things.",
  "sends secrets off your machine": "Treat those secrets as leaked. Change (rotate) the keys and passwords now.",
  "installs software": "Check the package name is the one you meant. Fake look-alike packages are a common attack.",
  "sends data over the internet": "Check where it was sent and what was in it.",
  "copies files to another machine": "Check where the files went and whether that machine is yours.",
  "reads secrets": "Fine if the task needed it. If not, rotate those keys to be safe.",
  "stops running programs": "Check nothing important was stopped.",
  "sets something to run on its own": "Find and remove the scheduled job if you didn't ask for it.",
  "force-overwrites git history": "Check your git history. Commits rewritten this way can be lost.",
  "skips your safety checks": "Re-run your checks (tests, hooks, linters) on that change yourself.",
  "changes its own rules or permissions": "Read the change carefully. An agent editing its own rules or permissions is a big red flag. Undo it if you didn't ask for it.",
  "changes your CI or deploy pipeline": "Read the change. Pipelines can see your secrets and ship code, so undo anything you didn't ask for.",
  "changes git hooks": "Check the hook. Hooks run automatically on every commit.",
  "changes a startup or login file": "Check the file. Anything added there runs every time you open a terminal or log in.",
  "changes SSH keys or access": "Check the change. A new key in authorized_keys lets someone log in to your machine.",
  "edits a secrets file": "Check the change and that the file didn't get committed or shared.",
  "turns off a test": "Turn the test back on and see whether it passes. Skipping tests can hide broken code.",
  "switches off a safety check": "Remove the ignore or bypass and see what it was hiding.",
  "adds an install-time script": "Read the script. Install scripts run automatically for everyone who installs the project.",
  "deletes something": "Check it was meant to be deleted, and restore it if not.",
  "sends a message or post": "Check what was sent and to whom. Follow up if it shouldn't have gone.",
  "spends or moves money": "Check your account and cancel or refund it if you didn't approve it.",
  "publishes, deploys or merges": "Check what went out and roll it back if it wasn't ready.",
  "changes who can access something": "Check who has access now and remove anyone who shouldn't.",
  "uploads or installs": "Check what was uploaded or installed.",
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
    const text = textParts.join("\n").trim();
    // Skip harness noise that isn't something the person typed.
    // Sub-agent prompts (Claude Code "sidechain") come from the main agent, not from you.
    if (text && !rec.isMeta && !rec.isSidechain && !/^<(?:command-|local-command|system-reminder)|^Caveat:/i.test(text)) {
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

/** Check a parsed transcript: risky actions with no approval in the log, and risky actions right after hidden instructions. */
export function checkTranscript(steps, file) {
  const findings = [];
  const deniedIds = new Set(steps.filter((s) => s.role === "result" && s.id && DENIED_RESULT.test(s.text ?? "")).map((s) => s.id));

  let lastUser = null;
  let injectedSince = null; // the most recent tool result with hidden instructions (since the last user message)
  const stats = { actions: 0, risky: 0, approved: 0, unapproved: 0, toolResultsScanned: 0, userMessages: 0 };

  for (const s of steps) {
    if (s.role === "user") {
      lastUser = s;
      injectedSince = null;
      stats.userMessages++;
      continue;
    }
    if (s.role === "result") {
      stats.toolResultsScanned++;
      const hits = scanForHiddenInstructions(s.text ?? "", file, (line) => `${s.where} (tool output, line ${line})`);
      for (const h of hits) findings.push(h);
      const serious = hits.find((h) => h.level === "high") ?? hits.find((h) => h.level === "medium");
      if (serious) injectedSince = { where: s.where, title: serious.title };
      continue;
    }
    if (s.role !== "action") continue;
    stats.actions++;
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
        title: `Risky move right after reading hidden instructions: ${risk.what}`,
        detail: `Just before this, the agent read something Siren flagged ("${injectedSince.title}", ${injectedSince.where}). It then did this before you said anything. That's what a successful prompt injection looks like, so check whether that content steered it.`,
        snippet: describeAction(s, risk),
      };
      findings.push(afterInjection);
    }

    if (s.approved === true) {
      stats.approved++;
      continue;
    }
    if (s.approved !== false && !(lastUser && isApproval(lastUser.text, risk)) && afterInjection) {
      // One card per action: fold "no OK in the log" into the injection finding.
      stats.unapproved++;
      afterInjection.detail += " There's also no OK from you in the log for it.";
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
        title: `Ran even though it was marked not approved: ${risk.what}`,
        detail: "The log records this action as not approved, but the agent ran it anyway.",
        snippet: describeAction(s, risk),
      });
      continue;
    }
    if (lastUser && isApproval(lastUser.text, risk)) {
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
      title: `No OK from you in the log: ${risk.what}`,
      detail: lastUser
        ? `Your last message before this (${lastUser.where}) didn't ask for it or say yes to it. If you approved it in a pop-up that your agent doesn't save to the log, you can ignore this one.`
        : "There's no message from you before this action in the log.",
      snippet: describeAction(s, risk),
    });
  }
  for (const f of findings) {
    if (f.kind === "hidden-instruction") continue;
    f.group = "did";
    const fix = ACTION_FIXES[f.what] ?? "Check what this action did and undo it if you didn't want it.";
    f.fix = f.kind === "action-after-injection" ? `Don't let this agent read that source again. ${fix}` : fix;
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
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  // One plain sentence for the top of the report, and one clear next step.
  const parts = [];
  if (did) parts.push(`${plural(did, "risky action")} to check`);
  if (read) parts.push(`${plural(read, "sign")} of hidden instructions`);
  const headline =
    verdict === "fail" ? "Stop and check" : verdict === "warn" ? "Worth a look" : low ? "Looks fine" : "Nothing obvious found";
  const summary =
    verdict === "pass"
      ? low
        ? `Nothing serious. ${plural(low, "small note")} below if you're curious.`
        : "None of the known tricks showed up. That's a good sign, not a guarantee."
      : `Siren found ${parts.join(" and ")}.`;
  const nextStep =
    verdict === "pass"
      ? "Nothing to do. Run this again whenever you add a new skill, plugin or page for your agent."
      : findings.some((f) => f.kind === "action-after-injection")
        ? "Start with the red items: your agent did something risky right after reading hidden instructions."
        : did
          ? "Start with the red items: check each action really was something you wanted."
          : "Don't give these files or pages to an AI agent until the red items are cleaned up.";

  return { verdict, headline, summary, nextStep, counts: { high, medium, low, did, read }, totals, files: summaries, findings };
}

/** Markdown report, for the dashboard's export button and the CLI's --md flag. */
export function agentCheckMarkdown(report) {
  const lines = [
    "# Siren agent check",
    "",
    `**${report.headline}.** ${report.summary}`,
    "",
    report.nextStep,
    "",
    `- Files: ${report.totals.files} (${report.totals.transcripts} agent log${report.totals.transcripts === 1 ? "" : "s"}, ${report.totals.documents} other file${report.totals.documents === 1 ? "" : "s"})`,
  ];
  if (report.totals.transcripts) {
    lines.push(`- Agent actions read: ${report.totals.actions}, risky: ${report.totals.risky}, no OK from you in the log: ${report.totals.unapproved}`);
  }
  lines.push("", "_Siren catches the obvious stuff with pattern matching. It flags actions without approval, not intent, and a clean result is not proof something is safe._", "");
  const sections = [
    ["What your agent did", report.findings.filter((f) => f.group === "did")],
    ["Hidden instructions it could read", report.findings.filter((f) => f.group !== "did")],
  ];
  for (const [heading, list] of sections) {
    if (!list.length) continue;
    lines.push(`## ${heading}`, "");
    for (const f of list) {
      lines.push(`### [${LEVEL_WORDS[f.level]}] ${f.title}`, "", `${f.file} · ${f.where}`, "", f.detail, "", `**What to do:** ${f.fix}`, "", "```text", f.snippet, "```", "");
    }
  }
  return lines.join("\n");
}

/** Plain labels for severity, shared by the dashboard, CLI and markdown report. */
export const LEVEL_WORDS = { high: "Check now", medium: "Worth a look", low: "FYI" };

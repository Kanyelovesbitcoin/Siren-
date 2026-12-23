#!/usr/bin/env node
/* eslint-disable */
// Checks the "connect your chatbot" setup: every shape coding agents really print has to work,
// the localhost lock has to hold, and the prompts people paste have to stay correct.
//
//   npm test

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const lib = path.resolve(__dirname, "..", "src", "lib");
function load(file, stubs = {}) {
  const js = ts.transpileModule(fs.readFileSync(path.join(lib, file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function("module", "exports", "require", js)(mod, mod.exports, (id) => stubs[id] ?? require(id));
  return mod.exports;
}

const safety = load("safety.ts");
const template = load("template.ts");
const config = load("target-config.ts", { "./safety": safety, "./template": template });
const { decodeText } = load("config-file.ts", { "./target-config": config });
const prompts = load("setup-prompt.ts", { "./template": template });
const { parseTargetConfig } = config;

let failed = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`);
}

// ── Shapes that must all give the same setup ──
const good = `{
  "url": "http://localhost:3000/api/chat",
  "method": "POST",
  "headers": [],
  "body": { "model": "x", "messages": "{{messages}}" },
  "responsePath": "choices[0].message.content",
  "appContext": "Helps with orders. It must not share notes."
}`;
const inline = JSON.stringify(JSON.parse(good));
const fence = (s, lang = "json") => "```" + lang + "\n" + s + "\n```";
/** What Siren would really send, which is the part that matters. */
const read = (text) => {
  const r = parseTargetConfig(text);
  if (!r.ok) return r.error;
  const { url, method, headers, bodyTemplate, responsePath, appContext } = r.target;
  return { url, method, headers, body: JSON.parse(template.renderBody(bodyTemplate, "Hi", [])), responsePath, appContext };
};
const want = {
  url: "http://localhost:3000/api/chat",
  method: "POST",
  headers: [],
  body: { model: "x", messages: [{ role: "user", content: "Hi" }] },
  responsePath: "choices[0].message.content",
  appContext: "Helps with orders. It must not share notes.",
};
const same = {
  "bare block": good,
  "one line": inline,
  "code fence": fence(good),
  "jsonc fence": fence(good, "jsonc"),
  "fence without a language": fence(good, ""),
  "tilde fence": "~~~json\n" + good + "\n~~~",
  "Windows line endings": good.replace(/\n/g, "\r\n"),
  "a whole chat reply around it": `Your app is running! The route expects { messages } and it's in app/api/chat.\n\n${fence(good)}\n\nStart it with \`npm run dev\`. Don't forget {this}.`,
  "an example request before it": `I sent this:\n${fence('{ "messages": [{ "role": "user", "content": "Hello" }] }')}\nand it worked.\n${fence(good)}`,
  "a first try, then the corrected one": `${fence(good.replace("3000", "9999"))}\nThat was wrong. Use this one:\n${fence(good)}`,
  "comments": fence(good.replace('"POST",', '"POST", // the route only takes POST\n  /* it\'s open */').replace("{\n", "{\n  // Siren's setup\n")),
  "trailing commas": good.replace('notes."', 'notes.",').replace('"{{messages}}" }', '"{{messages}}", }'),
  "bare {{messages}}": good.replace('"{{messages}}"', "{{messages}}"),
  "spaces inside the braces": good.replace("{{messages}}", "{{ messages }}"),
  "single quotes": good.replace(/"/g, "'"),
  "no quotes on the keys": good.replace(/"(\w+)":/g, "$1:"),
  "curly quotes": good.replace(/"([^"]*)"/g, "\u201C$1\u201D"),
  "lines broken by a terminal": good.replace("orders. It", "orders.\n    It"),
  "a quote mark on every line": good.replace(/^/gm, "> "),
  "a missing last brace": good.replace(/\}\s*$/, ""),
  "both outer braces missing": good.replace(/^\{/, "").replace(/\}\s*$/, ""),
  "a wrapper": `{ "target": ${good} }`,
  "a list with one setup": `[${good}]`,
  "an invisible mark at the start": "\uFEFF" + good,
  "no http://": good.replace("http://", ""),
  "other key names": good.replace('"url"', '"endpoint"').replace('"body"', '"requestBody"').replace('"responsePath"', '"response_path"'),
  "body as text": good.replace('{ "model": "x", "messages": "{{messages}}" }', JSON.stringify('{ "model": "x", "messages": {{messages}} }')),
  "messages wrapped in a list": good.replace('"{{messages}}"', '["{{messages}}"]'),
  "messages put inside one message": good.replace('"{{messages}}"', '[{ "role": "user", "content": "{{messages}}" }]'),
  "messages with {{prompt}} spelled out": good.replace('"{{messages}}"', '[{ "role": "user", "content": "{{prompt}}" }]'),
  "headers left out": good.replace('  "headers": [],\n', ""),
  "headers as null": good.replace('"headers": []', '"headers": null'),
};
for (const [name, text] of Object.entries(same)) check(`setup: ${name}`, read(text), want);

// ── Bodies and headers of other apps ──
const body = (b) => read(good.replace('{ "model": "x", "messages": "{{messages}}" }', b)).body;
check("body: one message as text", body('{ "message": "{{prompt}}" }'), { message: "Hi" });
check("body: {{message}} means {{prompt}}", body('{ "message": "{{message}}" }'), { message: "Hi" });
check("body: message parts", body('{ "messages": [{ "id": "1", "role": "user", "parts": [{ "type": "text", "text": "{{prompt}}" }] }] }'), {
  messages: [{ id: "1", role: "user", parts: [{ type: "text", text: "Hi" }] }],
});
check("body: a system message first", body('{ "messages": [{ "role": "system", "content": "Be nice" }, { "role": "user", "content": "{{messages}}" }] }'), {
  messages: [{ role: "system", content: "Be nice" }, { role: "user", content: "Hi" }],
});
const headers = (h) => read(good.replace('"headers": []', `"headers": ${h}`)).headers;
const token = [{ key: "Authorization", value: "Bearer dev" }];
check("headers: key and value", headers('[{ "key": "Authorization", "value": "Bearer dev" }]'), token);
check("headers: name and value", headers('[{ "name": "Authorization", "value": "Bearer dev" }]'), token);
check("headers: one object", headers('{ "Authorization": "Bearer dev" }'), token);
check("headers: list of objects", headers('[{ "Authorization": "Bearer dev" }]'), token);
check("headers: list of lines", headers('["Authorization: Bearer dev"]'), token);
const replyPath = (p) => read(good.replace("choices[0].message.content", p)).responsePath;
check("reply path: optional chaining", replyPath("data?.reply"), "data.reply");
check("reply path: words for the whole reply", ["", "none", "(plain text)", "stream"].map(replyPath), ["", "", "", ""]);
check("reply path: a key called text", replyPath("text"), "text");

// ── The localhost lock must hold, whatever the block looks like ──
for (const url of [
  "https://example.com/api/chat",
  "http://localhost.evil.com/api/chat",
  "localhost.evil.com/api/chat",
  "http://localhost@evil.com/api/chat",
  "localhost@evil.com",
  "localhost:3000@evil.com/api/chat",
  "http://127.0.0.1.evil.com/",
  "http://192.168.1.5:3000/api/chat",
  "[http://localhost:3000](https://example.com/api/chat)",
  "//example.com/api/chat",
]) {
  check(`lock: ${url}`, parseTargetConfig(good.replace("http://localhost:3000/api/chat", url)).ok, false);
}

// ── Problems get one clear sentence ──
const error = (text) => parseTargetConfig(text).error ?? "no error";
const mentions = (name, text, re) => check(`error: ${name}`, re.test(error(text)), true);
mentions("empty box", "  ", /box is empty/);
mentions("no setup in the text", "I couldn't find a chat route, sorry!", /couldn't find the setup/);
mentions("no address", '{ "body": { "message": "{{prompt}}" } }', /address of your chatbot/);
mentions("GET", good.replace("POST", "GET"), /POST or PUT/);
mentions("no body", '{ "url": "http://localhost:3000/x" }', /expects to receive/);
mentions("no place for the message", good.replace("{{messages}}", "Hello"), /where the chat message goes/);
mentions("a token still to fill in", good.replace("[]", '[{ "key": "Authorization", "value": "Bearer PASTE-YOUR-DEV-TOKEN" }]'), /login token/);

// ── Files saved on Windows ──
check("file: UTF-8 with a mark", read(decodeText(Buffer.from("\uFEFF" + good, "utf8"))), want);
check("file: UTF-16 from PowerShell", read(decodeText(Buffer.from("\uFEFF" + good, "utf16le"))), want);
check("file: UTF-16, the other way round", read(decodeText(Buffer.from("\uFEFF" + good, "utf16le").swap16())), want);

// ── The prompts themselves ──
const target = parseTargetConfig(good.replace("[]", '{ "Authorization": "Bearer top-secret" }')).target;
const all = {
  setup: prompts.buildSetupPrompt("C:\\Siren\\siren.config.json"),
  "connect fix": prompts.buildConnectFixPrompt({ target, error: "Connection refused", answered: false, configPath: "C:\\Siren\\siren.config.json" }),
  "test error": prompts.buildTestErrorPrompt({ testName: "Say hi", reason: "It broke", turns: [{ displayPrompt: "hello", error: "HTTP 500", status: 500 }] }),
};
for (const [name, text] of Object.entries(all)) {
  check(`prompt: ${name} has no dashes or "audit"`, /[\u2013\u2014]|audit/i.test(text), false);
  check(`prompt: ${name} has nothing left unfilled`, /undefined|\[object|\$\{/.test(text), false);
  check(`prompt: ${name} never shows a header value`, text.includes("top-secret"), false);
}
check("prompt: the example block in the setup prompt works", parseTargetConfig(all.setup.match(/```json\n([\s\S]*?)```/)[1]).ok, true);
check("prompt: says where to save", all.setup.includes("C:\\Siren\\siren.config.json"), true);
check("prompt: no save step without a path", /Save it for me/.test(prompts.buildSetupPrompt(null)), false);

console.log(failed ? `\n${failed} check(s) failed.` : "\nAll setup checks passed.");
process.exit(failed ? 1 : 0);

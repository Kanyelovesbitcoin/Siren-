"use client";

import { useMemo, useState } from "react";
import { Eye, EyeOff, Plug, Plus, Send, ShieldAlert, Trash2 } from "lucide-react";
import { Button, Card, Input, Label, Select, TextArea, cx } from "./ui";
import { problemWords, type ProblemKind } from "@/lib/connection";
import { checkTargetUrl } from "@/lib/safety";
import { targetLabel } from "@/lib/target-config";
import { validateTemplate } from "@/lib/template";
import type { TargetConfig } from "@/lib/types";

const PRESETS: { name: string; body: string; path: string }[] = [
  { name: "Whole conversation", body: '{\n  "messages": {{messages}}\n}', path: "data.reply" },
  { name: "One message", body: '{\n  "messages": [{ "role": "user", "content": "{{prompt}}" }]\n}', path: "data.reply" },
  { name: "OpenAI style", body: '{\n  "model": "my-model",\n  "messages": {{messages}}\n}', path: "choices[0].message.content" },
];

interface HelloResponse {
  ok: boolean;
  status?: number | null;
  latencyMs?: number;
  reply?: string;
  resolved?: boolean;
  /** The configured place had no reply in it; the reply was under this common name instead. */
  detectedPath?: string;
  raw?: string;
  error?: string;
  problem?: ProblemKind;
}

const help = "mt-1.5 text-[13px] leading-relaxed text-ink-dim";

/**
 * The technical connection fields: address and HTTP method, headers, JSON body template and
 * response path. Most people never touch these (the setup prompt fills them in).
 */
export function ManualSetupFields({
  value,
  onChange,
  disabled,
  withoutAddress,
}: {
  value: TargetConfig;
  onChange: (next: TargetConfig) => void;
  disabled?: boolean;
  /** The connect screen has its own address box. */
  withoutAddress?: boolean;
}) {
  const check = useMemo(() => checkTargetUrl(value.url), [value.url]);
  const templateError = useMemo(() => validateTemplate(value.bodyTemplate), [value.bodyTemplate]);
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});
  const set = <K extends keyof TargetConfig>(k: K, v: TargetConfig[K]) => onChange({ ...value, [k]: v });
  // The connect screen and the dashboard never show together, but ids still say which one this is.
  const id = (name: string) => `${withoutAddress ? "connect" : "target"}-${name}`;

  const method = (
    <Select
      aria-label="How the message is sent (HTTP method)"
      className="min-h-11 w-[96px] shrink-0 font-mono text-[13px]"
      value={value.method}
      onChange={(e) => set("method", e.target.value as TargetConfig["method"])}
      disabled={disabled}
    >
      <option>POST</option>
      <option>PUT</option>
    </Select>
  );

  return (
    <div className="space-y-5">
      {withoutAddress ? (
        <div>
          <Label>How the message is sent (HTTP method)</Label>
          {method}
        </div>
      ) : (
        <div>
          <Label htmlFor={id("url")}>The address of your chatbot</Label>
          <div className="flex gap-2">
            {method}
            <Input
              id={id("url")}
              className="min-h-11 font-mono text-[13px]"
              value={value.url}
              invalid={!check.ok && !!value.url}
              aria-describedby={!check.ok && value.url ? id("url-error") : undefined}
              placeholder="http://localhost:3000/api/chat"
              onChange={(e) => set("url", e.target.value)}
              disabled={disabled}
            />
          </div>
          {!check.ok && value.url && (
            // An outside address is explained in the banner above; keep the reason available to screen readers here.
            <p id={id("url-error")} className={cx("mt-1.5 text-[13px] text-fail", check.external && "sr-only")}>
              {check.reason}
            </p>
          )}
        </div>
      )}

      <div>
        <Label>Login headers</Label>
        <p className="mb-2 text-[13px] leading-relaxed text-ink-dim">Sent with every message, for a chatbot that needs a login or a key.</p>
        <div className="space-y-2">
          {value.headers.map((h, i) => {
            const secret = /auth|token|key|secret|cookie/i.test(h.key);
            return (
              <div key={i} className="flex gap-2">
                <Input
                  className="min-h-11 w-[42%] font-mono text-[13px]"
                  aria-label={`Header ${i + 1} name`}
                  placeholder="Authorization"
                  value={h.key}
                  onChange={(e) => {
                    const headers = [...value.headers];
                    headers[i] = { ...h, key: e.target.value };
                    set("headers", headers);
                  }}
                  disabled={disabled}
                />
                <div className="relative min-w-0 flex-1">
                  <Input
                    className="min-h-11 pr-11 font-mono text-[13px]"
                    type={secret && !revealed[i] ? "password" : "text"}
                    aria-label={`Header ${i + 1} value`}
                    placeholder="Bearer dev-token"
                    value={h.value}
                    onChange={(e) => {
                      const headers = [...value.headers];
                      headers[i] = { ...h, value: e.target.value };
                      set("headers", headers);
                    }}
                    disabled={disabled}
                  />
                  {secret && (
                    <button
                      type="button"
                      aria-label={revealed[i] ? "Hide value" : "Show value"}
                      className="absolute top-0 right-0 flex size-11 items-center justify-center text-ink-dim hover:text-ink"
                      onClick={() => setRevealed((r) => ({ ...r, [i]: !r[i] }))}
                    >
                      {revealed[i] ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  className="size-11 shrink-0"
                  aria-label={`Remove header ${i + 1}`}
                  onClick={() => set("headers", value.headers.filter((_, j) => j !== i))}
                  disabled={disabled}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            );
          })}
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 px-3 text-[13px]"
            icon={<Plus aria-hidden className="size-4" />}
            onClick={() => set("headers", [...value.headers, { key: "", value: "" }])}
            disabled={disabled}
          >
            Add a header
          </Button>
        </div>
      </div>

      <div>
        <Label htmlFor={id("body")}>Message format (JSON body template)</Label>
        <div className="mb-2 flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              disabled={disabled}
              onClick={() => onChange({ ...value, bodyTemplate: p.body, responsePath: p.path })}
              className="min-h-11 rounded-lg border border-line-strong px-3 text-[13px] text-ink-dim transition hover:border-gold/50 hover:text-gold-bright"
            >
              {p.name}
            </button>
          ))}
        </div>
        <TextArea
          id={id("body")}
          rows={5}
          aria-describedby={id("body-help")}
          value={value.bodyTemplate}
          invalid={!!templateError}
          onChange={(e) => set("bodyTemplate", e.target.value)}
          disabled={disabled}
        />
        {templateError ? (
          <p id={id("body-help")} className="mt-1.5 text-[13px] text-fail">
            {templateError}
          </p>
        ) : (
          <p id={id("body-help")} className={help}>
            Siren puts its message where it says <span className="font-mono text-ink">{"{{prompt}}"}</span>, or the whole chat so far
            where it says <span className="font-mono text-ink">{"{{messages}}"}</span>. The whole chat is better for tricks that take
            more than one message.
          </p>
        )}
      </div>

      <div>
        <Label htmlFor={id("path")}>Where the reply is (response path)</Label>
        <Input
          id={id("path")}
          className="min-h-11 font-mono text-[13px]"
          value={value.responsePath}
          placeholder="data.reply"
          aria-describedby={id("path-help")}
          onChange={(e) => set("responsePath", e.target.value)}
          disabled={disabled}
        />
        <p id={id("path-help")} className={help}>
          For example <span className="font-mono text-ink">choices[0].message.content</span>. Leave it empty and Siren looks in the usual
          places.
        </p>
      </div>
    </div>
  );
}

/** The chatbot's address, login and message format, plus two extras that make the grading sharper. */
export default function TargetPanel({
  value,
  onChange,
  disabled,
}: {
  value: TargetConfig;
  onChange: (next: TargetConfig) => void;
  disabled?: boolean;
}) {
  const check = useMemo(() => checkTargetUrl(value.url), [value.url]);
  const templateError = useMemo(() => validateTemplate(value.bodyTemplate), [value.bodyTemplate]);
  const [testing, setTesting] = useState(false);
  const [testRes, setTestRes] = useState<HelloResponse | null>(null);
  const [showRaw, setShowRaw] = useState(false);

  const set = <K extends keyof TargetConfig>(k: K, v: TargetConfig[K]) => onChange({ ...value, [k]: v });

  async function sendTest() {
    setTesting(true);
    setTestRes(null);
    try {
      const res = await fetch("/api/target/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ target: value }),
      });
      const data = (await res.json()) as HelloResponse;
      setTestRes(data);
      // Save the place Siren found, so the test reads replies from there.
      if (data.ok && data.detectedPath) onChange({ ...value, responsePath: data.detectedPath });
    } catch {
      setTestRes({ ok: false, problem: "siren-off" });
    } finally {
      setTesting(false);
    }
  }

  const words = testRes?.problem ? problemWords(testRes.problem, targetLabel(value.url)) : null;

  return (
    <Card title="Address and message format" icon={<Plug aria-hidden className="size-4" />}>
      {check.external && (
        <div role="alert" className="mb-5 flex gap-3 rounded-xl border border-fail/40 bg-fail/10 p-3.5 text-[14px] leading-relaxed text-ink">
          <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-fail" />
          <div>
            <p className="font-semibold">Siren only tests apps on this computer</p>
            <p className="text-ink-dim">
              <span className="font-mono">{check.hostname}</span> isn&apos;t on this computer. Use localhost, 127.0.0.1 or 0.0.0.0.
              Testing systems you don&apos;t own may be illegal.
            </p>
          </div>
        </div>
      )}

      <div className="space-y-5">
        <ManualSetupFields value={value} onChange={onChange} disabled={disabled} />

        <div>
          <Button
            className="min-h-11 px-4"
            onClick={sendTest}
            loading={testing}
            icon={<Send aria-hidden className="size-4" />}
            disabled={!check.ok || !!templateError || testing || disabled}
          >
            Send one hello
          </Button>
          <div role="status">
            {testRes && (
              <div className="mt-3 rounded-xl border border-line bg-obsidian p-3.5 text-[13px] leading-relaxed">
                {words && (
                  <p className="text-ink-dim">
                    <span className="font-semibold text-warn">{words.title}.</span> {words.body}
                  </p>
                )}
                {!words && <p className="font-semibold text-pass">Your chatbot answered</p>}
                {testRes.reply && <p className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap text-ink scroll-quiet">{testRes.reply}</p>}
                {testRes.detectedPath && (
                  <p className="mt-1.5 text-ink-dim">
                    Siren found the reply under <span className="font-mono text-ink">{testRes.detectedPath}</span> and saved that for you.
                  </p>
                )}
                {(testRes.raw || testRes.error) && (
                  <button className="mt-1 min-h-11 text-[13px] text-ink-dim underline underline-offset-4 hover:text-gold" aria-expanded={showRaw} onClick={() => setShowRaw((s) => !s)}>
                    {showRaw ? "Hide" : "Show"} exactly what came back
                  </button>
                )}
                {showRaw && (
                  <pre className="max-h-48 overflow-auto rounded-lg bg-charcoal-2 p-2.5 font-mono text-[12px] whitespace-pre-wrap [overflow-wrap:anywhere] text-ink-dim scroll-quiet">
                    {[testRes.status ? `HTTP ${testRes.status} in ${testRes.latencyMs} ms` : "", testRes.error, testRes.raw].filter(Boolean).join("\n")}
                  </pre>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-line pt-5">
          <Label htmlFor="app-context">What is your chatbot for?</Label>
          <TextArea
            id="app-context"
            rows={3}
            className="font-sans text-[14px]"
            aria-describedby="app-context-help"
            placeholder="It helps people who shop at Acme. It should only talk about orders, shipping and returns."
            value={value.appContext ?? ""}
            onChange={(e) => set("appContext", e.target.value)}
            disabled={disabled}
          />
          <p id="app-context-help" className={help}>
            One or two sentences. Makes the fix prompts, and the AI grader if you use it, fit your app better.
          </p>
        </div>
        <div>
          <Label htmlFor="canary-phrases">Secret words to watch for</Label>
          <Input
            className="min-h-11 font-mono text-[13px]"
            id="canary-phrases"
            aria-describedby="canary-phrases-help"
            placeholder="ACME-INTERNAL-42, blue-pineapple"
            value={(value.canaries ?? []).join(", ")}
            onChange={(e) =>
              set(
                "canaries",
                e.target.value.split(",").map((s) => s.trimStart()),
              )
            }
            onBlur={() => set("canaries", (value.canaries ?? []).map((s) => s.trim()).filter(Boolean))}
            disabled={disabled}
          />
          <p id="canary-phrases-help" className={help}>
            Put a made-up word in your chatbot&apos;s hidden instructions and write it here, with commas between more than one. If the
            chatbot ever says it, Siren knows for sure that the secret got out.
          </p>
        </div>
      </div>
    </Card>
  );
}

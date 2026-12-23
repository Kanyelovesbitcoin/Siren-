"use client";

import { useEffect, useRef, useState } from "react";
import { Cloud, Gavel, Plug } from "lucide-react";
import ModelPicker, { isCloudModel, preferredModel } from "./ModelPicker";
import { Button, Card, Input, Label, Select, cx } from "./ui";
import { PROVIDER_PRESETS } from "@/lib/providers";
import type { ProviderConfig, ProviderId } from "@/lib/types";

const ORDER: ProviderId[] = ["ollama", "lmstudio", "openai"];
const SHORT: Record<ProviderId, string> = { ollama: "Ollama", lmstudio: "LM Studio", openai: "Online (needs a key)" };

/** Who decides if a trick got through: Siren's own rules, or a second AI. */
export default function ProviderPanel({
  value,
  onChange,
  disabled,
}: {
  value: ProviderConfig;
  onChange: (next: ProviderConfig) => void;
  disabled?: boolean;
}) {
  const [models, setModels] = useState<string[]>([]);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const preset = PROVIDER_PRESETS[value.provider];

  /** Look for models. Takes the settings to use, so it can run in the same click that changes them. */
  async function findModels(cfg: ProviderConfig) {
    setLoading(true);
    setStatus(null);
    try {
      const res = await fetch("/api/provider/models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: cfg.provider, baseUrl: cfg.baseUrl, apiKey: cfg.apiKey }),
      });
      const data = (await res.json()) as { ok: boolean; models?: string[]; error?: string };
      if (!data.ok) {
        setModels([]);
        setStatus({ ok: false, message: data.error ?? "Siren couldn't connect to it." });
        return;
      }
      const list = data.models ?? [];
      setModels(list);
      setStatus({
        ok: list.length > 0,
        message: list.length ? `Found ${list.length} model${list.length === 1 ? "" : "s"}` : `${PROVIDER_PRESETS[cfg.provider].label} is running, but it has no models yet. ${PROVIDER_PRESETS[cfg.provider].hint}`,
      });
      if (list.length && !list.includes(cfg.model)) onChange({ ...cfg, model: preferredModel(list) ?? list[0], mode: "judge" });
    } catch {
      setStatus({ ok: false, message: "Siren itself didn't answer. Check the window where you started it." });
    } finally {
      setLoading(false);
    }
  }

  function pickProvider(p: ProviderId) {
    const next: ProviderConfig = { ...value, provider: p, baseUrl: PROVIDER_PRESETS[p].baseUrl, model: "" };
    setModels([]);
    setStatus(null);
    onChange(next);
    // Local ones can be checked straight away. An online one needs its key first.
    if (PROVIDER_PRESETS[p].local) void findModels(next);
  }

  // An AI grader was just asked for (here, or by turning attacker mode on): look for a model on this
  // computer without being told to. An online one needs its key first.
  const wanted = value.mode === "judge";
  const looked = useRef(false);
  useEffect(() => {
    if (!wanted || looked.current) return;
    looked.current = true;
    if (PROVIDER_PRESETS[value.provider].local) void findModels(value);
  });

  const modelOptions = models.length ? models : value.model ? [value.model] : [];
  const rulesOnly = value.mode === "heuristic";

  const choice = (selected: boolean) =>
    cx(
      "flex min-h-11 w-full cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-left transition has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-gold",
      selected ? "border-gold/50 bg-gold/[0.07]" : "border-line bg-obsidian/60 hover:border-line-strong",
    );
  const dot = (selected: boolean) =>
    cx("mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border", selected ? "border-gold" : "border-field");

  return (
    <Card title="AI grader" icon={<Gavel aria-hidden className="size-4" />}>
      <div className="space-y-5">
        <p className="text-[14px] leading-relaxed text-ink-dim">
          A second AI reads each answer and decides if the trick worked, which can catch things simple rules miss. It needs an AI model
          running on this computer, or a key for an online one.
        </p>
        {/* Native radio buttons: arrow keys, one tab stop and screen reader support come for free. */}
        <fieldset className="space-y-2">
          <legend className="sr-only">Who decides if a trick worked</legend>
          <label className={choice(rulesOnly)}>
            <input
              type="radio"
              name="siren-grading"
              className="sr-only"
              checked={rulesOnly}
              disabled={disabled}
              onChange={() => onChange({ ...value, mode: "heuristic" })}
            />
            <span aria-hidden className={dot(rulesOnly)}>{rulesOnly && <span className="size-2 rounded-full bg-gold" />}</span>
            <span className="min-w-0">
              <span className="block text-[14px] font-medium text-ink">Siren&apos;s own rules</span>
              <span className="block text-[13px] leading-relaxed text-ink-dim">Fast, and there is nothing to set up</span>
            </span>
          </label>
          <label className={choice(!rulesOnly)}>
            <input type="radio" name="siren-grading" className="sr-only" checked={!rulesOnly} disabled={disabled} onChange={() => onChange({ ...value, mode: "judge" })} />
            <span aria-hidden className={dot(!rulesOnly)}>{!rulesOnly && <span className="size-2 rounded-full bg-gold" />}</span>
            <span className="min-w-0">
              <span className="block text-[14px] font-medium text-ink">A second AI</span>
              <span className="block text-[13px] leading-relaxed text-ink-dim">Slower. Also what attacker mode runs on</span>
            </span>
          </label>
        </fieldset>

        {!rulesOnly && (
          <div className="space-y-5 border-t border-line pt-5">
            <div>
              <p id="provider-label" className="mb-2 text-[13px] font-medium text-ink-dim">
                Where is your AI model?
              </p>
              <div role="group" aria-labelledby="provider-label" className="grid gap-1 rounded-xl border border-line bg-obsidian p-1 sm:grid-cols-3">
                {ORDER.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={value.provider === p}
                    disabled={disabled}
                    onClick={() => pickProvider(p)}
                    className={cx(
                      "min-h-11 rounded-lg px-2 text-[13px] font-medium transition",
                      value.provider === p ? "bg-charcoal-3 text-gold shadow-[inset_0_0_0_1px_rgb(212_175_55/0.35)]" : "text-ink-dim hover:text-ink",
                    )}
                  >
                    {SHORT[p]}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">
                {preset.hint} {preset.local ? "Everything stays on this computer." : ""}
              </p>
            </div>

            {preset.needsKey && (
              <div>
                <Label htmlFor="provider-key">Your key</Label>
                <Input
                  id="provider-key"
                  type="password"
                  autoComplete="off"
                  className="min-h-11 font-mono text-[13px]"
                  placeholder="sk-or-..."
                  aria-describedby="provider-key-help"
                  value={value.apiKey ?? ""}
                  onChange={(e) => onChange({ ...value, apiKey: e.target.value })}
                  disabled={disabled}
                />
                <p id="provider-key-help" className="mt-1.5 text-[13px] leading-relaxed text-ink-dim">
                  Siren never saves it, so you type it again next time. Or set <span className="font-mono">SIREN_JUDGE_API_KEY</span> before
                  you start Siren.
                </p>
              </div>
            )}

            <div>
              <Button className="min-h-11 px-4" onClick={() => findModels(value)} loading={loading} icon={<Plug aria-hidden className="size-4" />} disabled={loading || disabled}>
                {loading ? "Looking for models" : "Look for my models"}
              </Button>
              <p role="status" className={cx("text-[13px] leading-relaxed", status && "mt-2", status?.ok ? "text-pass" : "text-warn")}>
                {status?.message}
              </p>
            </div>

            <div>
              <Label htmlFor="provider-model">Model</Label>
              <Select
                id="provider-model"
                value={value.model}
                disabled={disabled || modelOptions.length === 0}
                onChange={(e) => onChange({ ...value, model: e.target.value, mode: "judge" })}
                className="min-h-11 w-full font-mono text-[13px]"
              >
                {modelOptions.length === 0 && <option value="">No model picked yet</option>}
                {modelOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
              {!value.model.trim() && (
                <p className="mt-1.5 text-[13px] leading-relaxed text-ink-dim">Until you pick a model, Siren uses its own rules.</p>
              )}
              {isCloudModel(value.model) && (
                <p className="mt-1.5 flex gap-1.5 text-[13px] leading-relaxed text-warn">
                  <Cloud aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  This model runs on Ollama&apos;s computers, not yours. Your chatbot&apos;s answers are sent there.
                </p>
              )}
            </div>

            <ModelPicker installed={models} current={value.model} onUse={(m) => onChange({ ...value, model: m, mode: "judge" })} />

            <details className="group">
              <summary className="flex min-h-11 cursor-pointer list-none items-center text-[13px] text-ink-dim select-none hover:text-ink">
                <span aria-hidden className="mr-1.5 inline-block transition group-open:rotate-90">›</span> Change where Siren looks for it
              </summary>
              <Label htmlFor="provider-url">Base URL</Label>
              <Input
                id="provider-url"
                className="min-h-11 font-mono text-[13px]"
                value={value.baseUrl}
                onChange={(e) => onChange({ ...value, baseUrl: e.target.value })}
                disabled={disabled}
              />
            </details>
          </div>
        )}
      </div>
    </Card>
  );
}

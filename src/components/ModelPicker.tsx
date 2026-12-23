"use client";

import { Cloud, Cpu, Laptop, Server } from "lucide-react";
import catalog from "@/data/attacker-models.json";
import { CopyButton, cx } from "./ui";
import { bestInstalled, isTiny } from "@/lib/pick-model";

interface CatalogModel {
  id: string;
  name: string;
  family: string;
  pull: string;
  lmstudioSearch?: string;
  match: string;
  size: string;
  tier: "laptop" | "desktop" | "workstation" | "cloud";
  status: "ready" | "cloud" | "pending";
  recommended?: boolean;
  note: string;
}

const MODELS = catalog.models as CatalogModel[];

const TIER: Record<CatalogModel["tier"], { label: string; icon: React.ComponentType<{ className?: string }>; cls: string }> = {
  laptop: { label: "Fits many laptops", icon: Laptop, cls: "text-pass border-pass/30" },
  desktop: { label: "Needs a strong computer (24 GB or more)", icon: Cpu, cls: "text-ink-dim border-line-strong" },
  workstation: { label: "Needs a huge computer", icon: Server, cls: "text-warn border-warn/30" },
  cloud: { label: "Runs online", icon: Cloud, cls: "text-warn border-warn/40 bg-warn/10" },
};

/** Pick the best installed model: catalog order (top pick first), then whatever is installed. */
export function preferredModel(installed: string[]): string | undefined {
  const ranked = [...MODELS].sort((a, b) => Number(!!b.recommended) - Number(!!a.recommended));
  for (const m of ranked) {
    // A tiny version of a recommended model isn't the one I recommend.
    const hit = bestInstalled(installed.filter((name) => name.toLowerCase().includes(m.match.toLowerCase()) && !isCloudModel(name) && !isTiny(name)));
    if (hit) return hit;
  }
  return bestInstalled(installed.filter((name) => !isCloudModel(name))) ?? installed[0];
}

export function isCloudModel(name: string) {
  return /:cloud\b|-cloud$/i.test(name);
}

export default function ModelPicker({
  installed,
  current,
  onUse,
}: {
  installed: string[];
  current: string;
  onUse: (model: string) => void;
}) {
  return (
    <details className="group rounded-xl border border-line bg-charcoal-2/50">
      <summary className="flex min-h-11 cursor-pointer list-none items-center px-3.5 text-[13px] font-medium text-ink-dim select-none hover:text-ink">
        <span aria-hidden className="mr-1.5 inline-block transition group-open:rotate-90">›</span>
        No model yet? See some good ones
      </summary>
      <p className="px-3.5 pb-3 text-[13px] leading-relaxed text-ink-dim">
        Copy a line, paste it into a terminal and press Enter. When the download is done, press{" "}
        <span className="text-ink">Look for my models</span>.
      </p>
      <ul className="space-y-2 px-3.5 pb-3.5">
        {MODELS.map((m) => {
          const match = installed.find((name) => name.toLowerCase().includes(m.match.toLowerCase()));
          const active = !!match && match === current;
          const tier = TIER[m.tier];
          const TierIcon = tier.icon;
          return (
            <li key={m.id} className={cx("rounded-xl border p-3.5", active ? "border-gold/50 bg-gold/[0.06]" : "border-line bg-obsidian/60")}>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                <span className="text-[14px] font-medium text-ink">{m.name}</span>
                {m.recommended && <span className="rounded-md border border-gold/40 px-1.5 py-px text-[12px] font-medium text-gold">Try this first</span>}
                <span className={cx("inline-flex items-center gap-1.5 rounded-md border px-1.5 py-px text-[12px]", tier.cls)}>
                  <TierIcon aria-hidden className="size-3" />
                  {tier.label}
                </span>
                <span className="text-[12px] text-ink-dim">{m.size}</span>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-ink-dim">{m.note}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {match ? (
                  <button
                    onClick={() => onUse(match)}
                    disabled={active}
                    className={cx(
                      "min-h-11 rounded-lg border px-3 text-[13px] font-medium transition",
                      active ? "border-gold/50 text-gold" : "border-pass/40 text-pass hover:bg-pass/10",
                    )}
                  >
                    {active ? "In use" : `You have it. Use ${match}`}
                  </button>
                ) : m.pull ? (
                  <>
                    <code className="rounded-lg bg-charcoal-3 px-2.5 py-1.5 font-mono text-[12.5px] [overflow-wrap:anywhere] text-ink">{m.pull}</code>
                    <CopyButton text={m.pull} label="Copy" variant="ghost" className="min-h-11 px-3 text-[13px]" />
                  </>
                ) : (
                  <span className="text-[13px] text-ink-dim">
                    Not in Ollama yet{m.lmstudioSearch ? <>. Search LM Studio for “{m.lmstudioSearch}”</> : null}
                  </span>
                )}
              </div>
            </li>
          );
        })}
        <li className="text-[13px] leading-relaxed text-ink-dim">
          Want your own in this list? Add it to <span className="font-mono">src/data/attacker-models.json</span>
        </li>
      </ul>
    </details>
  );
}

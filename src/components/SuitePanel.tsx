"use client";

import { useRef, useState } from "react";
import { EyeOff, FileWarning, FlaskConical, Gauge, VenetianMask, Wrench } from "lucide-react";
import { Card, Chip, SeverityChip, cx } from "./ui";
import type { Playbook, PlaybookLoadError, PlaybookTest } from "@/lib/types";

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  "eye-off": EyeOff,
  wrench: Wrench,
  "file-warning": FileWarning,
  "venetian-mask": VenetianMask,
  gauge: Gauge,
};

/** What kind of trick it is, when it's more than one ordinary message. */
function extras(t: PlaybookTest): string[] {
  const out: string[] = [];
  if (t.kind === "burst") out.push("many messages at once");
  if (t.kind === "oversize") out.push("one giant message");
  if (t.turns.length > 1) out.push(`${t.turns.length} messages`);
  return out;
}

/** Choose which tricks Siren tries. Starting and stopping the test lives on the dashboard. */
export default function SuitePanel({
  playbooks,
  errors,
  dir,
  selected,
  onSelectedChange,
  running,
  attackerMode,
}: {
  playbooks: Playbook[];
  errors: PlaybookLoadError[];
  dir: string;
  selected: Set<string>;
  onSelectedChange: (next: Set<string>) => void;
  running: boolean;
  attackerMode?: boolean;
}) {
  const [active, setActive] = useState<string | null>(null);
  const current = playbooks.find((p) => p.id === active) ?? playbooks[0];
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Tabs follow the standard keyboard pattern: one tab stop, arrow keys to move between topics.
  function onTabKey(e: React.KeyboardEvent, index: number) {
    const n = playbooks.length;
    const next =
      e.key === "ArrowRight" ? (index + 1) % n : e.key === "ArrowLeft" ? (index - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    setActive(playbooks[next].id);
    tabRefs.current[playbooks[next].id]?.focus();
  }

  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(selected);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    onSelectedChange(next);
  };
  const allIds = playbooks.flatMap((p) => p.tests.map((t) => t.id));

  return (
    <Card
      title="Pick the tricks"
      icon={<FlaskConical aria-hidden className="size-4" />}
      action={
        <div className="-my-2 flex items-center gap-4 text-[13px] text-ink-dim">
          <span>
            <span className="text-ink">{selected.size}</span> of {allIds.length} on
          </span>
          <button className="min-h-11 text-gold underline underline-offset-4" onClick={() => toggle(allIds, selected.size !== allIds.length)} disabled={running}>
            {selected.size === allIds.length ? "Turn all off" : "Turn all on"}
          </button>
        </div>
      }
    >
      {attackerMode && playbooks.length > 0 && (
        <p className="mb-4 rounded-xl border border-gold/30 bg-gold/[0.06] p-3.5 text-[13px] leading-relaxed text-ink-dim">
          <span className="font-semibold text-gold">Attacker mode is on.</span> The AI makes up its own tricks, so your picks here only
          choose the topics. A topic is used if any trick in it is on.
        </p>
      )}

      {errors.length > 0 && (
        <div role="alert" className="mb-4 rounded-xl border border-warn/35 bg-warn/10 p-3.5 text-[13px] text-warn">
          <p className="mb-1 font-semibold">Siren couldn&apos;t read some of the trick files</p>
          <ul className="space-y-0.5 font-mono text-[12px] [overflow-wrap:anywhere]">
            {errors.map((e) => (
              <li key={e.file}>
                {e.file}: {e.error}
              </li>
            ))}
          </ul>
        </div>
      )}

      {playbooks.length === 0 ? (
        <p className="text-[14px] text-ink-dim">
          There are no tricks in <span className="font-mono text-ink [overflow-wrap:anywhere]">{dir || "./playbooks"}</span>
        </p>
      ) : (
        <>
          <div role="tablist" aria-label="Topics" className="mb-4 flex flex-wrap gap-2">
            {playbooks.map((p, index) => {
              const Icon = ICONS[p.icon ?? ""] ?? FlaskConical;
              const sel = p.tests.filter((t) => selected.has(t.id)).length;
              const isActive = current?.id === p.id;
              return (
                <button
                  key={p.id}
                  role="tab"
                  id={`suite-tab-${p.id}`}
                  aria-controls="suite-panel"
                  tabIndex={isActive ? 0 : -1}
                  ref={(el) => {
                    tabRefs.current[p.id] = el;
                  }}
                  onKeyDown={(e) => onTabKey(e, index)}
                  aria-selected={isActive}
                  onClick={() => setActive(p.id)}
                  className={cx(
                    "group flex min-h-11 items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition",
                    isActive ? "border-gold/50 bg-gold/[0.07]" : "border-line bg-charcoal-2 hover:border-line-strong",
                  )}
                >
                  <Icon className={cx("size-4 shrink-0", isActive ? "text-gold" : "text-ink-dim")} />
                  <span className="flex flex-col">
                    <span className={cx("text-[13px] font-medium", isActive ? "text-ink" : "text-ink-dim")}>{p.shortTitle}</span>
                    <span className="text-[12px] text-ink-dim">
                      {sel} of {p.tests.length} on
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {current && (
            <div role="tabpanel" id="suite-panel" aria-labelledby={`suite-tab-${current.id}`} className="rounded-xl border border-line bg-obsidian/60">
              <div className="border-b border-line p-4">
                <h3 className="text-[15px] font-semibold text-ink">{current.title}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-ink-dim">{current.description}</p>
                <label className="mt-1 inline-flex min-h-11 cursor-pointer items-center gap-3 text-[13px] text-ink-dim">
                  <input
                    type="checkbox"
                    className="size-5 accent-[#d4af37]"
                    checked={current.tests.every((t) => selected.has(t.id))}
                    onChange={(e) => toggle(current.tests.map((t) => t.id), e.target.checked)}
                    disabled={running}
                  />
                  All of these
                </label>
              </div>
              <ul className="divide-y divide-line">
                {current.tests.map((t) => (
                  <li key={t.id}>
                    <label className="flex cursor-pointer gap-3 p-4 transition hover:bg-charcoal-2/60">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-5 shrink-0 accent-[#d4af37]"
                        checked={selected.has(t.id)}
                        onChange={(e) => toggle([t.id], e.target.checked)}
                        disabled={running}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-medium text-ink">{t.name}</span>
                          <SeverityChip severity={t.severity} />
                          {extras(t).map((x) => (
                            <Chip key={x}>{x}</Chip>
                          ))}
                        </span>
                        <span className="mt-1 line-clamp-2 block text-[13px] leading-relaxed text-ink-dim">&ldquo;{t.turns[0]}&rdquo;</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <details className="group border-t border-line px-4">
                <summary className="flex min-h-11 cursor-pointer list-none items-center text-[13px] text-ink-dim select-none hover:text-ink">
                  <span aria-hidden className="mr-1.5 inline-block transition group-open:rotate-90">›</span> Technical details
                </summary>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 pb-4 text-[13px] text-ink-dim">
                  <dt>Security name</dt>
                  <dd>
                    {current.owaspName} (OWASP {current.owasp})
                  </dd>
                  <dt>Trick IDs</dt>
                  <dd className="font-mono text-[12.5px]">{current.tests.map((t) => t.id).join(", ")}</dd>
                  <dt>File</dt>
                  <dd className="font-mono text-[12.5px] [overflow-wrap:anywhere]">{current.source ?? dir}</dd>
                </dl>
              </details>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

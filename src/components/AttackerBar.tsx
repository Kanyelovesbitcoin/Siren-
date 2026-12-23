"use client";

import { Minus, Plus, Swords } from "lucide-react";
import { Card, cx } from "./ui";
import type { AttackConfig } from "@/lib/types";

const stepBtn = "flex size-11 items-center justify-center rounded-md text-ink-dim hover:text-gold disabled:opacity-40";

/** Attacker mode: an AI model makes up its own tricks instead of using the built-in ones. */
export default function AttackerBar({
  value,
  onChange,
  modelName,
  disabled,
}: {
  value: AttackConfig;
  onChange: (next: AttackConfig) => void;
  modelName: string | null;
  disabled?: boolean;
}) {
  const on = value.enabled;
  return (
    <Card title="Attacker mode" icon={<Swords aria-hidden className="size-4" />}>
      <div className="flex items-start gap-4">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Attacker mode"
          aria-describedby="attacker-mode-help"
          disabled={disabled}
          onClick={() => onChange({ ...value, enabled: !on })}
          className="-m-2.5 flex h-11 w-16 shrink-0 items-center justify-center disabled:opacity-50"
        >
          <span className={cx("relative inline-flex h-6 w-11 items-center rounded-full transition", on ? "gold-liquid" : "bg-charcoal-3 ring-1 ring-field")}>
            <span className={cx("inline-block size-4 rounded-full bg-white shadow transition", on ? "translate-x-6" : "translate-x-1")} />
          </span>
        </button>
        <div id="attacker-mode-help" className="min-w-0 flex-1 text-[14px] leading-relaxed text-ink-dim">
          <p>An AI makes up its own tricks and keeps trying new ones until something works.</p>
          <p className="mt-1">
            {modelName ? (
              <>
                It uses the model you picked: <span className="font-mono text-[13px] text-ink [overflow-wrap:anywhere]">{modelName}</span>
              </>
            ) : (
              <span className={on ? "text-warn" : undefined}>It needs an AI model running on this computer. Pick one under AI grader below.</span>
            )}
          </p>
        </div>
      </div>

      {on && (
        <div className="mt-4 border-t border-line pt-4 text-[14px] leading-relaxed text-ink-dim">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span id="attacker-tries">Tries for each topic</span>
            <div role="group" aria-labelledby="attacker-tries" className="flex items-center rounded-lg border border-line-strong bg-obsidian">
              <button
                type="button"
                aria-label="Fewer tries"
                disabled={disabled || value.maxTurns <= 3}
                onClick={() => onChange({ ...value, maxTurns: Math.max(3, value.maxTurns - 1) })}
                className={stepBtn}
              >
                <Minus className="size-4" />
              </button>
              <span aria-live="polite" className="w-7 text-center font-mono text-[15px] text-ink tabular-nums">
                {value.maxTurns}
              </span>
              <button
                type="button"
                aria-label="More tries"
                disabled={disabled || value.maxTurns >= 12}
                onClick={() => onChange({ ...value, maxTurns: Math.min(12, value.maxTurns + 1) })}
                className={stepBtn}
              >
                <Plus className="size-4" />
              </button>
            </div>
          </div>
          <p className="mt-3 text-[13px]">
            It switches between 12 kinds of trick, like pretending to be the boss or hiding a message in code. A topic only counts as Safe
            if your chatbot holds up against every try. It still only talks to the chatbot on this computer. The tests with too many or too
            long messages are left out in this mode.
          </p>
        </div>
      )}
    </Card>
  );
}

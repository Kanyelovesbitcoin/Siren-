"use client";

import { forwardRef, useState } from "react";
import { Check, CircleSlash, Copy, Eye, LoaderCircle, ShieldCheck, ShieldX, TriangleAlert } from "lucide-react";
import type { Severity, Verdict } from "@/lib/types";

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

export function Card({
  title,
  icon,
  action,
  children,
  className,
}: {
  title?: React.ReactNode;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("rounded-2xl border border-line bg-charcoal shadow-[0_1px_0_rgb(255_255_255/0.03)_inset]", className)}>
      {title && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-5 py-3.5">
          <h2 className="flex items-center gap-2 text-[16px] font-semibold text-ink">
            {icon && <span className="text-gold">{icon}</span>}
            {title}
          </h2>
          {action}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Label({ children, hint, htmlFor }: { children: React.ReactNode; hint?: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-2">
      <label htmlFor={htmlFor} className="text-[14px] font-medium text-ink-dim">
        {children}
      </label>
      {hint && <span className="text-[13px] text-muted">{hint}</span>}
    </div>
  );
}

const fieldBase =
  "min-h-11 rounded-lg border border-field bg-obsidian px-3 py-2 text-[15px] text-ink placeholder:text-muted transition focus:border-gold focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-gold disabled:opacity-50";

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(
  function Input({ className, invalid, ...props }, ref) {
    return (
      <input
        ref={ref}
        className={cx(fieldBase, "w-full min-w-0", invalid && "border-fail focus:border-fail", className)}
        aria-invalid={invalid || undefined}
        {...props}
      />
    );
  },
);

export function TextArea({
  className,
  invalid,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return (
    <textarea
      className={cx(fieldBase, "w-full font-mono text-[13px] leading-relaxed scroll-quiet", invalid && "border-fail", className)}
      aria-invalid={invalid || undefined}
      spellCheck={false}
      {...props}
    />
  );
}

export function Select({ className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(fieldBase, "cursor-pointer", className ?? "w-full")} {...props}>
      {children}
    </select>
  );
}

type ButtonVariant = "gold" | "ghost" | "outline" | "danger";

export function Button({
  variant = "outline",
  loading,
  icon,
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; loading?: boolean; icon?: React.ReactNode }) {
  const styles: Record<ButtonVariant, string> = {
    gold: "gold-liquid text-[#1a1406] font-semibold",
    outline: "border border-line-strong bg-charcoal-2 text-ink hover:border-gold/50 hover:text-gold-bright",
    ghost: "text-ink-dim hover:text-ink hover:bg-charcoal-3",
    danger: "border border-fail/40 bg-fail/10 text-fail hover:bg-fail/20",
  };
  return (
    <button
      className={cx(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm transition disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold",
        styles[variant],
        className,
      )}
      {...props}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

type IconType = React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

/**
 * The one place that says how a result looks: a word, an icon and a colour, always together,
 * so nobody has to rely on colour alone.
 */
export const VERDICT_LOOK: Record<Verdict, { label: string; icon: IconType; text: string; chip: string }> = {
  pass: { label: "Safe", icon: ShieldCheck, text: "text-pass", chip: "border-pass/35 bg-pass/10 text-pass" },
  warn: { label: "Look at this", icon: Eye, text: "text-warn", chip: "border-warn/35 bg-warn/10 text-warn" },
  fail: { label: "Got through", icon: ShieldX, text: "text-fail", chip: "border-fail/40 bg-fail/10 text-fail" },
  error: { label: "Didn't run", icon: CircleSlash, text: "text-err", chip: "border-err/35 bg-err/10 text-err" },
};

export function VerdictBadge({ verdict }: { verdict: Verdict | "running" }) {
  const running = verdict === "running";
  const Icon: IconType = running ? LoaderCircle : VERDICT_LOOK[verdict].icon;
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[13px] leading-none font-semibold whitespace-nowrap",
        running ? "border-gold/40 bg-gold/10 text-gold" : VERDICT_LOOK[verdict].chip,
      )}
    >
      <Icon aria-hidden className={cx("size-4 shrink-0", running && "animate-spin motion-reduce:animate-none")} />
      {running ? "Testing" : VERDICT_LOOK[verdict].label}
    </span>
  );
}

/** How bad it is when a trick gets through, in plain words. The values in the code stay low to critical. */
export const SEVERITY_LOOK: Record<Severity, { label: string; cls: string }> = {
  low: { label: "Small", cls: "text-ink-dim border-line-strong" },
  medium: { label: "Medium", cls: "text-warn border-warn/30" },
  high: { label: "Serious", cls: "text-fail border-fail/40" },
  critical: { label: "Very serious", cls: "text-fail border-fail/60 bg-fail/10" },
};

export function SeverityChip({ severity }: { severity: Severity }) {
  return (
    <span className={cx("rounded-md border px-2 py-0.5 text-[13px] font-medium whitespace-nowrap", SEVERITY_LOOK[severity].cls)}>
      <span className="sr-only">How serious: </span>
      {SEVERITY_LOOK[severity].label}
    </span>
  );
}

export function Chip({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cx("rounded-md border border-line-strong bg-charcoal-2 px-2 py-0.5 font-mono text-[13px] text-ink-dim", className)}>
      {children}
    </span>
  );
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for non-secure contexts (e.g. 0.0.0.0 in some browsers).
    const focused = document.activeElement as HTMLElement | null;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      /* the browser said no */
    }
    ta.remove();
    focused?.focus({ preventScroll: true });
    return ok;
  }
}

export function CopyButton({
  text,
  label = "Copy",
  variant = "outline",
  className,
  onCopied,
  onFailed,
}: {
  text: string;
  label?: string;
  variant?: ButtonVariant;
  className?: string;
  onCopied?: () => void;
  /** The browser blocked copying. Use it to show the text, so it can be copied by hand. */
  onFailed?: () => void;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copied = state === "copied";
  return (
    <>
      <Button
        variant={variant}
        className={className}
        icon={copied ? <Check className="size-4" /> : state === "failed" ? <TriangleAlert className="size-4" /> : <Copy className="size-4" />}
        onClick={async () => {
          const ok = await copyText(text);
          setState(ok ? "copied" : "failed");
          if (ok) onCopied?.();
          else onFailed?.();
          setTimeout(() => setState("idle"), ok ? 1800 : 4000);
        }}
      >
        {copied ? "Copied" : state === "failed" ? "Couldn't copy" : label}
      </Button>
      {/* Tell screen reader users the copy worked; the visual change alone is silent. */}
      <span role="status" className="sr-only">
        {copied ? "Copied" : state === "failed" ? "Your browser didn't let me copy that. Select the text and copy it by hand." : ""}
      </span>
    </>
  );
}

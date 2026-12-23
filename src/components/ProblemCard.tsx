"use client";

import { TriangleAlert } from "lucide-react";
import { Button, CopyButton } from "./ui";
import { problemWords, retriesByItself, type ProblemKind } from "@/lib/connection";

const quiet = "min-h-11 text-[13px] text-gold underline underline-offset-4";

/** Siren couldn't talk to the chatbot: what happened in plain words, and one button. */
export default function ProblemCard({
  kind,
  label,
  detail,
  prompt,
  startsAfter,
  onRetry,
  onChangeAddress,
  onUseAnyway,
  onCopied,
}: {
  kind: ProblemKind;
  /** Short name of the address, for example localhost:3000/api/chat */
  label: string;
  /** The exact error, kept behind "What exactly happened". */
  detail?: string;
  /** The prompt that gets Claude Code or Cursor to sort it out. */
  prompt: string;
  /** The test starts by itself once the chatbot answers. */
  startsAfter: boolean;
  onRetry: () => void;
  onChangeAddress: () => void;
  /** The chatbot did answer, just oddly. Lets someone carry on anyway. */
  onUseAnyway?: () => void;
  onCopied?: () => void;
}) {
  const words = problemWords(kind, label);
  const main =
    kind === "busy" ? (
      <Button variant="gold" className="min-h-11 px-5" onClick={onRetry}>
        {words.button}
      </Button>
    ) : kind === "not-local" ? (
      <Button variant="gold" className="min-h-11 px-5" onClick={onChangeAddress}>
        {words.button}
      </Button>
    ) : kind === "siren-off" ? (
      <Button variant="gold" className="min-h-11 px-5" onClick={() => window.location.reload()}>
        {words.button}
      </Button>
    ) : (
      <CopyButton variant="gold" className="min-h-11 px-5" label={words.button} text={prompt} onCopied={onCopied} />
    );
  const copies = !["busy", "not-local", "siren-off"].includes(kind);

  return (
    <div role="alert" data-problem={kind} className="rounded-2xl border border-warn/40 bg-warn/[0.07] p-5">
      <p className="flex items-start gap-2.5 text-base font-semibold text-ink">
        <TriangleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-warn" />
        {words.title}
      </p>
      <p className="mt-2 text-[14px] leading-relaxed text-ink-dim [overflow-wrap:anywhere]">{words.body}</p>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1">
        {main}
        {kind !== "busy" && kind !== "not-local" && kind !== "siren-off" && (
          <button className={quiet} onClick={onRetry}>
            Try again now
          </button>
        )}
        {copies && (
          <button className={quiet} onClick={onChangeAddress}>
            Change the address
          </button>
        )}
        {onUseAnyway && (
          <button className={quiet} onClick={onUseAnyway}>
            Use it anyway
          </button>
        )}
      </div>
      {copies && (
        <p className="mt-2 text-[13px] leading-relaxed text-ink-dim">
          Paste the prompt into Claude Code or Cursor, in your app&apos;s folder.
        </p>
      )}
      {retriesByItself(kind) && (
        <p className="mt-3 flex items-start gap-2 text-[13px] leading-relaxed text-ink-dim">
          <span aria-hidden className="siren-pulse mt-1.5 size-2 shrink-0 rounded-full bg-gold" />
          Siren tries again every 5 seconds. As soon as your chatbot answers, it connects{startsAfter ? " and starts the test" : ""}.
        </p>
      )}
      {detail && (
        <details className="group mt-2">
          <summary className="flex min-h-11 cursor-pointer list-none items-center text-[13px] text-ink-dim select-none hover:text-ink">
            <span aria-hidden className="mr-1.5 inline-block transition group-open:rotate-90">›</span> What exactly happened
          </summary>
          <p className="rounded-lg bg-obsidian/70 p-3 font-mono text-[12.5px] leading-relaxed [overflow-wrap:anywhere] text-ink-dim">
            {label}
            <br />
            {detail}
          </p>
        </details>
      )}
    </div>
  );
}

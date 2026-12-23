"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ClipboardPaste, House, LoaderCircle, TriangleAlert } from "lucide-react";
import ProblemCard from "./ProblemCard";
import { ManualSetupFields } from "./TargetPanel";
import { Button, CopyButton, Input, TextArea, cx } from "./ui";
import { tidyAddress, type ProblemKind } from "@/lib/connection";
import { checkTargetUrl } from "@/lib/safety";
import { buildSetupPrompt } from "@/lib/setup-prompt";
import { parseTargetConfig } from "@/lib/target-config";
import type { TargetConfig } from "@/lib/types";

/** Result of saying hello to a chatbot. */
export interface Connection {
  status: "checking" | "ok" | "fail";
  /** Short address, for example localhost:3000/api/chat */
  label: string;
  reply?: string;
  problem?: ProblemKind;
  /** The exact error. */
  error?: string;
  /** Siren found the reply under this name and saved it to the setup. */
  fixedPath?: string;
  /** The chatbot sends its answer as a stream of small pieces instead of one message. */
  streams?: boolean;
  /** The app answered, but with an error (as opposed to not answering at all). */
  answered?: boolean;
}

const summaryCls = "flex min-h-12 cursor-pointer list-none items-center px-4 text-[14px] font-medium text-ink-dim select-none hover:text-ink";

function Step({ n, title, state, children }: { n: number; title: string; state: "now" | "done" | "later"; children: React.ReactNode }) {
  return (
    <li
      aria-current={state === "now" ? "step" : undefined}
      className={cx("flex gap-4 rounded-2xl border p-5", state === "now" ? "border-gold/45 bg-charcoal" : "border-line bg-charcoal/50")}
    >
      <span
        aria-hidden
        className={cx(
          "flex size-9 shrink-0 items-center justify-center rounded-full border text-[15px] font-semibold",
          state === "done" ? "border-pass/50 bg-pass/10 text-pass" : state === "now" ? "border-gold bg-gold/10 text-gold" : "border-line-strong text-ink-dim",
        )}
      >
        {state === "done" ? <Check className="size-4" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="pt-1 text-[17px] font-semibold tracking-tight text-ink">
          <span className="sr-only">Step {n}: </span>
          {title}
          {state === "done" && <span className="sr-only"> (done)</span>}
        </h2>
        <div className="mt-1.5 text-[14px] leading-relaxed text-ink-dim">{children}</div>
      </div>
    </li>
  );
}

/** "1 min 20 s", and whether that is long enough to offer some help. */
function useWaited(since: number | null): { text: string; long: boolean } {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  if (since === null) return { text: "", long: false };
  const s = Math.max(0, Math.round((now - since) / 1000));
  const m = Math.floor(s / 60);
  return { text: m ? `${m} min ${s % 60} s` : `${s} s`, long: s >= 120 };
}

/**
 * Connect your own chatbot: copy a prompt, paste it into Claude Code or Cursor, and watch Siren
 * connect. Typing the address by hand and pasting an answer are both here too, just quieter.
 */
export default function ConnectScreen({
  configPath,
  copiedAt,
  onCopied,
  found,
  onUseFound,
  foundError,
  conn,
  problemPrompt,
  draft,
  onDraftChange,
  onApplySetup,
  onHello,
  onRetry,
  onUseAnyway,
  onFixCopied,
  autoRun,
  onAutoRunChange,
  startAtAddress,
  onHome,
}: {
  /** Where the prompt asks Claude Code or Cursor to save the setup. */
  configPath: string | null;
  /** When the setup prompt was copied. From then on Siren is waiting for a setup. */
  copiedAt: number | null;
  onCopied: () => void;
  /** A setup saved earlier that isn't in use yet: its short address. */
  found: string | null;
  onUseFound: () => void;
  foundError?: string;
  conn: Connection | null;
  problemPrompt: string;
  draft: TargetConfig;
  onDraftChange: (next: TargetConfig) => void;
  /** A setup block was pasted in. */
  onApplySetup: (next: TargetConfig) => void;
  /** "Say hello" from the address box. */
  onHello: (next: TargetConfig) => void;
  onRetry: () => void;
  onUseAnyway: () => void;
  onFixCopied: () => void;
  autoRun: boolean;
  onAutoRunChange: (next: boolean) => void;
  /** Came here to change the address: open that box and put the cursor in it. */
  startAtAddress: boolean;
  onHome: () => void;
}) {
  const prompt = useMemo(() => buildSetupPrompt(configPath), [configPath]);
  const [pasted, setPasted] = useState("");
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [addressOpen, setAddressOpen] = useState(startAtAddress);
  const [addressError, setAddressError] = useState<string | null>(null);
  const addressRef = useRef<HTMLInputElement | null>(null);
  const statusRef = useRef<HTMLDivElement | null>(null);
  const waited = useWaited(copiedAt);

  const checking = conn?.status === "checking";
  const failed = conn?.status === "fail";
  const waiting = copiedAt !== null && !conn;
  const step1 = copiedAt !== null || conn ? "done" : "now";
  const step2 = conn ? "done" : copiedAt !== null ? "now" : "later";
  const step3 = conn || waiting ? "now" : "later";

  // Whatever just happened shows in step 3. Bring it into view if the person is further down the page.
  useEffect(() => {
    if (conn) statusRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [conn]);

  function changeAddress() {
    setAddressOpen(true);
    // Just after the box has opened, and after the page has moved focus to its heading.
    setTimeout(() => {
      addressRef.current?.scrollIntoView({ block: "center" });
      addressRef.current?.focus({ preventScroll: true });
      addressRef.current?.select();
    }, 50);
  }

  useEffect(() => {
    if (startAtAddress) changeAddress();
  }, [startAtAddress]);

  function applyPasted() {
    const parsed = parseTargetConfig(pasted);
    if (!parsed.ok || !parsed.target) {
      setPasteError(parsed.error ?? "Siren couldn't read that. Copy the whole block and paste it again.");
      return;
    }
    setPasteError(null);
    setPasted("");
    onApplySetup(parsed.target);
  }

  function hello(e: React.FormEvent) {
    e.preventDefault();
    const url = tidyAddress(draft.url);
    const check = checkTargetUrl(url);
    if (!check.ok) {
      setAddressError(
        !url
          ? "Type the address of your chatbot first."
          : check.external
            ? `${check.hostname} isn't on this computer. Siren only tests apps that run right here, like http://localhost:3000`
            : (check.reason ?? "Siren can't use that address. It should look like http://localhost:3000/api/chat"),
      );
      addressRef.current?.focus();
      return;
    }
    setAddressError(null);
    onHello({ ...draft, url });
  }

  const doneLine = (text: React.ReactNode) => (
    <li className="flex items-start gap-2 text-[14px] text-ink-dim">
      <Check aria-hidden className="mt-1 size-3.5 shrink-0 text-pass" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
    </li>
  );

  return (
    <main className="mx-auto max-w-[720px] px-4 py-8 sm:px-6 sm:py-12">
      <h1 data-screen-heading tabIndex={-1} className="text-3xl font-semibold tracking-tight text-ink outline-none sm:text-4xl">
        Connect your chatbot
      </h1>
      <p className="mt-3 text-[15px] leading-relaxed text-ink-dim">
        Claude Code or Cursor does the hard part. You copy one thing and paste it.
      </p>
      <p className="mt-3 flex gap-2.5 rounded-xl border border-warn/35 bg-warn/[0.07] px-4 py-3 text-[14px] leading-relaxed text-ink">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
        <span>
          <span className="font-semibold">Use pretend data first.</span> Some tricks tell your chatbot to delete accounts or email
          every customer. If it can really do that, don&apos;t connect it to real people.
        </span>
      </p>

      {found && !waiting && !conn && (
        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border border-pass/35 bg-pass/[0.07] p-4">
          <p className="min-w-0 flex-1 text-[14px] leading-relaxed text-ink">
            Siren found a setup you saved before, for <span className="font-mono text-[13px] [overflow-wrap:anywhere]">{found}</span>
          </p>
          <Button className="min-h-11 px-4" onClick={onUseFound}>
            Use it
          </Button>
        </div>
      )}

      <ol className="mt-6 space-y-3">
        <Step n={1} title="Copy this prompt" state={step1}>
          <CopyButton
            text={prompt}
            label={step1 === "now" ? "Copy the prompt" : "Copy it again"}
            variant={step1 === "now" ? "gold" : "outline"}
            className="mt-1.5 min-h-11 w-full px-5 sm:w-auto"
            onCopied={onCopied}
          />
        </Step>
        <Step n={2} title="Paste it into Claude Code or Cursor" state={step2}>
          Open the folder your app is in, paste the prompt and press Enter. It starts your app if needed and tells Siren where the chat is.
        </Step>
        <Step n={3} title="Siren says hello to your chatbot" state={step3}>
          <div ref={statusRef} role="status" className="scroll-my-24">
            {!conn && !waiting && <p>Nothing to do here. This part happens by itself.</p>}
            {waiting && (
              <ul className="space-y-1.5">
                {doneLine("You copied the prompt")}
                <li className="flex items-start gap-2 text-[14px] text-ink">
                  <span aria-hidden className="siren-pulse mt-1.5 size-2 shrink-0 rounded-full bg-gold" />
                  <span>
                    Waiting for Claude Code or Cursor to finish <span aria-hidden className="text-ink-dim">({waited.text})</span>
                  </span>
                </li>
                {waited.long && (
                  <li className="pl-4 text-[14px] leading-relaxed text-ink-dim">
                    Has it finished already? Copy the block of text it gave you and paste it under{" "}
                    <span className="text-ink">Claude Code or Cursor gave me text to paste</span>
                  </li>
                )}
              </ul>
            )}
            {checking && (
              <ul className="space-y-1.5">
                {doneLine(
                  <>
                    Got the address: <span className="font-mono text-[13px] text-ink">{conn.label}</span>
                  </>,
                )}
                <li className="flex items-start gap-2 text-[14px] text-ink">
                  <LoaderCircle aria-hidden className="mt-1 size-3.5 shrink-0 animate-spin text-gold" />
                  Saying hello and waiting for an answer
                </li>
              </ul>
            )}
            {failed && <p>Something is in the way. Here is what happened and what to do:</p>}
            {conn?.status === "ok" && doneLine("Your chatbot said hello back")}
          </div>
          {foundError && !conn && (
            <p role="alert" className="mt-3 rounded-xl border border-warn/40 bg-warn/[0.07] p-3.5 text-[14px] leading-relaxed text-ink-dim">
              <span className="font-semibold text-ink">Siren got an answer but couldn&apos;t use it.</span> {foundError} Copy the prompt
              again and send it once more.
            </p>
          )}
        </Step>
      </ol>

      {failed && (
        <div className="mt-3">
          <ProblemCard
            kind={conn.problem ?? "app-error"}
            label={conn.label}
            detail={conn.error}
            prompt={problemPrompt}
            startsAfter={autoRun}
            onRetry={onRetry}
            onChangeAddress={changeAddress}
            onUseAnyway={conn.problem === "strange-reply" ? onUseAnyway : undefined}
            onCopied={onFixCopied}
          />
        </div>
      )}

      <div className="mt-8 space-y-3">
        <h2 className="text-[14px] font-semibold text-ink-dim">Other ways to connect</h2>
        <details className="group rounded-2xl border border-line bg-charcoal/50" open={addressOpen} onToggle={(e) => setAddressOpen(e.currentTarget.open)}>
          <summary className={summaryCls}>
            <span aria-hidden className="mr-2 inline-block transition group-open:rotate-90">›</span> I know the address of my chatbot
          </summary>
          <form className="px-4 pb-4" onSubmit={hello} noValidate>
            <label htmlFor="chatbot-address" className="text-[14px] text-ink-dim">
              The address of your chatbot
            </label>
            <div className="mt-2 flex flex-col gap-2.5 sm:flex-row">
              <Input
                id="chatbot-address"
                ref={addressRef}
                className="min-h-11 font-mono text-[14px]"
                placeholder="http://localhost:3000/api/chat"
                autoComplete="off"
                spellCheck={false}
                value={draft.url}
                invalid={!!addressError}
                aria-describedby={addressError ? "chatbot-address-error" : "chatbot-address-help"}
                onChange={(e) => {
                  onDraftChange({ ...draft, url: e.target.value });
                  setAddressError(null);
                }}
              />
              <Button type="submit" className="min-h-11 px-5 whitespace-nowrap" loading={checking} disabled={checking}>
                Say hello
              </Button>
            </div>
            {addressError ? (
              <p id="chatbot-address-error" role="alert" className="mt-2 text-[13px] leading-relaxed text-fail">
                {addressError}
              </p>
            ) : (
              <p id="chatbot-address-help" className="mt-2 text-[13px] leading-relaxed text-ink-dim">
                Not sure? Type the address you see when you open your app, like http://localhost:3000. Siren looks for the chat in the
                usual places.
              </p>
            )}
            <details className="group/dev mt-2">
              <summary className="flex min-h-11 cursor-pointer list-none items-center text-[13px] text-ink-dim select-none hover:text-ink">
                <span aria-hidden className="mr-1.5 inline-block transition group-open/dev:rotate-90">›</span> Login headers and message format
              </summary>
              <ManualSetupFields value={draft} onChange={onDraftChange} withoutAddress />
            </details>
          </form>
        </details>

        <details className="group rounded-2xl border border-line bg-charcoal/50">
          <summary className={summaryCls}>
            <span aria-hidden className="mr-2 inline-block transition group-open:rotate-90">›</span> Claude Code or Cursor gave me text to paste
          </summary>
          <div className="px-4 pb-4">
            <label htmlFor="setup-paste" className="text-[14px] text-ink-dim">
              Paste the whole block it gave you
            </label>
            <TextArea
              id="setup-paste"
              rows={5}
              className="mt-2"
              aria-describedby={pasteError ? "setup-paste-error" : undefined}
              placeholder={'{\n  "url": "http://localhost:3000/api/chat",\n  ...\n}'}
              value={pasted}
              invalid={!!pasteError}
              onChange={(e) => {
                setPasted(e.target.value);
                setPasteError(null);
              }}
            />
            {pasteError && (
              <p id="setup-paste-error" role="alert" className="mt-1.5 text-[13px] leading-relaxed text-fail">
                {pasteError}
              </p>
            )}
            <Button className="mt-2.5 min-h-11 px-4" icon={<ClipboardPaste aria-hidden className="size-4" />} onClick={applyPasted} disabled={!pasted.trim() || checking}>
              Use this
            </Button>
          </div>
        </details>

        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[14px] text-ink-dim">
          <input type="checkbox" className="size-5 shrink-0 accent-[#d4af37]" checked={autoRun} onChange={(e) => onAutoRunChange(e.target.checked)} />
          Start the test as soon as my chatbot connects
        </label>
        <button className="inline-flex min-h-11 items-center gap-2 text-[14px] text-gold underline underline-offset-4" onClick={onHome}>
          <House aria-hidden className="size-4" />
          Back to the start
        </button>
      </div>
    </main>
  );
}

"use client";

/** Everything a beginner can ignore, behind one door. Closed until someone opens it. */
export default function MoreOptions({
  open,
  onToggle,
  changes,
  onReset,
  children,
}: {
  open: boolean;
  onToggle: (open: boolean) => void;
  /** What is different from normal, in plain words, so nothing is changed without it showing. */
  changes: string[];
  onReset: () => void;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4">
        <button
          type="button"
          className="inline-flex min-h-11 items-center text-[14px] text-ink-dim hover:text-ink"
          aria-expanded={open}
          aria-controls="more-options"
          onClick={() => onToggle(!open)}
        >
          <span aria-hidden className={open ? "mr-2 inline-block rotate-90 transition" : "mr-2 inline-block transition"}>
            ›
          </span>
          More options
        </button>
        {changes.length > 0 && (
          <span className="flex flex-wrap items-center gap-x-3 text-[13px] text-ink-dim">
            <span>
              Changed: <span className="text-ink">{changes.join(", ")}</span>
            </span>
            <button type="button" className="min-h-11 text-gold underline underline-offset-4" onClick={onReset}>
              Put back to normal
            </button>
          </span>
        )}
      </div>
      <div id="more-options" hidden={!open} className="mt-3 space-y-4">
        {open && children}
      </div>
    </div>
  );
}

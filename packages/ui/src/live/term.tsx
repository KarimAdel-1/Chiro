import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cx, LiveIcon } from "./primitives";
import { fill, useLiveStrings } from "./strings";

/**
 * Term explanations (spec 06 Req 22): the interviewer selects a term in a question, a key point
 * or the transcript and gets a one-line plain explanation. `TermLayer` offers "Explain" next to
 * the selection; `TermField` is the keyboard path (type the term). The app sends `term.explain`
 * and resolves with the `term.explanation` text, or null for "No explanation available".
 */

export type ExplainTerm = (term: string) => Promise<string | null>;

/** The longest term the realtime service accepts (Req 22.1). */
export const TERM_MAX = 60;

/** Trim a selection to a term: one line, 1–60 characters, no outer punctuation. */
export function toTerm(raw: string): string | null {
  if (/[\r\n]/.test(raw.trim())) return null;
  const term = raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^\p{L}\p{N}.]+|[^\p{L}\p{N}+#]+$/gu, "");
  return term && term.length <= TERM_MAX ? term : null;
}

type Answer = { term: string; text: string | null | undefined };

/** One explanation at a time; a newer request wins over an older answer. */
function useExplain(onExplain: ExplainTerm) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const seq = useRef(0);
  const run = useCallback(
    (term: string) => {
      const n = ++seq.current;
      setAnswer({ term, text: undefined });
      onExplain(term).then(
        (text) => n === seq.current && setAnswer({ term, text }),
        () => n === seq.current && setAnswer({ term, text: null }),
      );
    },
    [onExplain],
  );
  const close = useCallback(() => {
    seq.current++;
    setAnswer(null);
  }, []);
  return { answer, run, close };
}

function AnswerText({ answer }: { answer: Answer }) {
  const t = useLiveStrings();
  return (
    <p className="text-[12.5px] leading-[1.5] text-muted" role="status" aria-live="polite">
      <span className="font-medium text-ink">{answer.term}</span>
      {": "}
      {answer.text === undefined
        ? t.explaining
        : answer.text === null
          ? t.noExplanation
          : answer.text.replace(new RegExp(`^${escapeRe(answer.term)}\\s*:\\s*`, "i"), "")}
    </p>
  );
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const POPOVER_W = 300;

/** Wraps live panels: selecting a term inside offers "Explain" next to it. */
export function TermLayer({
  onExplain,
  children,
  className,
}: {
  onExplain?: ExplainTerm;
  children: ReactNode;
  className?: string;
}) {
  const t = useLiveStrings();
  const root = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<{ term: string; x: number; y: number } | null>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const { answer, run, close } = useExplain(onExplain ?? (async () => null));

  useEffect(() => {
    if (!onExplain) return;
    const check = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return setPick(null);
      const range = sel.getRangeAt(0);
      if (!root.current?.contains(range.commonAncestorContainer)) return setPick(null);
      const term = toTerm(sel.toString());
      if (!term) return setPick(null);
      const r = range.getBoundingClientRect();
      setPick({
        term,
        x: Math.max(8, Math.min(r.left, window.innerWidth - POPOVER_W - 8)),
        y: r.bottom + 6,
      });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPick(null);
        close();
      } else if (e.shiftKey) check();
    };
    const hide = () => setPick(null);
    document.addEventListener("mouseup", check);
    document.addEventListener("keyup", onKey);
    window.addEventListener("scroll", hide, true);
    return () => {
      document.removeEventListener("mouseup", check);
      document.removeEventListener("keyup", onKey);
      window.removeEventListener("scroll", hide, true);
    };
  }, [onExplain, close]);

  return (
    <div ref={root} className={className}>
      {children}
      {pick ? (
        <button
          type="button"
          // Keep the selection: a click on a button would clear it before `click` fires.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setAt({ x: pick.x, y: pick.y });
            run(pick.term);
            setPick(null);
            window.getSelection()?.removeAllRanges();
          }}
          style={{ left: pick.x, top: pick.y }}
          className="fixed z-50 flex h-8 max-w-[300px] items-center gap-1.5 truncate rounded-full bg-ink px-3 text-[12.5px] font-medium text-white focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <LiveIcon name="spark" className="h-3.5 w-3.5 shrink-0" />
          {fill(t.explainQuoted, { term: pick.term })}
        </button>
      ) : null}
      {answer && at ? (
        <div
          role="dialog"
          aria-label={fill(t.explanationOf, { term: answer.term })}
          style={{ left: at.x, top: at.y, width: POPOVER_W }}
          className="fixed z-50 rounded-[16px] border border-line/70 bg-white p-3.5"
        >
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <AnswerText answer={answer} />
            </div>
            <button
              type="button"
              onClick={close}
              aria-label={t.closeExplanation}
              className="-m-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-subtle hover:bg-surface hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              <LiveIcon name="close" className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The keyboard path: type a term and press Enter. */
export function TermField({
  onExplain,
  className,
}: {
  onExplain: ExplainTerm;
  className?: string;
}) {
  const t = useLiveStrings();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const { answer, run, close } = useExplain(onExplain);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cx(
          "-ms-2 self-start rounded-full px-2 py-1 text-[12px] text-subtle underline-offset-2 hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
          className,
        )}
      >
        {t.explainTerm}
      </button>
    );
  return (
    <div className={cx("grid gap-2", className)}>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const term = toTerm(draft);
          if (term) run(term);
        }}
      >
        <input
          aria-label={t.termToExplain}
          autoFocus
          maxLength={TERM_MAX}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              close();
            }
          }}
          placeholder={t.termPlaceholder}
          className="h-9 min-w-0 flex-1 rounded-full border border-line bg-white px-3.5 text-[13px] focus:ring-2 focus:ring-accent/30 focus:outline-none"
        />
        <button
          type="submit"
          className="h-9 shrink-0 rounded-full bg-ink px-3.5 text-[12.5px] font-medium text-white focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {t.explain}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            close();
          }}
          className="h-9 shrink-0 rounded-full px-2.5 text-[12.5px] text-subtle hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {t.close}
        </button>
      </form>
      {answer ? <AnswerText answer={answer} /> : null}
    </div>
  );
}

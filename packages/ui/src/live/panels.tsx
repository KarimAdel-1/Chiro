import { motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CoverageItem, LiveSourceRef, SuggestionOut } from "@ii/validation";
import { Avatar, cx, LiveIcon, Panel, PanelHeader, Pill, Voice, type Tone } from "./primitives";
import { fill, LIVE_STRINGS_EN, useLiveStrings, type LiveStrings } from "./strings";
import { TermField, type ExplainTerm } from "./term";

/**
 * The live panels (spec 06 task 12, D30): the same components in the browser practice page and
 * the desktop live window. They render what the realtime service pushes; they never show a
 * score, rating, ranking or verdict, and shown suggestions never move (new ones go below).
 */

/* ------------------------------------------------------------------------------ transcript */

export type TranscriptLine = {
  id: string;
  who: "interviewer" | "candidate" | "other";
  name: string;
  atMs: number;
  text: string;
  /** Still being spoken (partial text). */
  live?: boolean;
  /** In person: the speaker label hasn't arrived yet (D29). */
  pending?: boolean;
  note?: string;
};

export const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

const STORED = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One line's text, editable in place (Req 22.1: the copilot reads the corrected text). */
function LineText({
  line,
  onEdit,
}: {
  line: TranscriptLine;
  onEdit?: (id: string, text: string) => void;
}) {
  const t = useLiveStrings();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(line.text);
  const editable = !!onEdit && !line.live && STORED.test(line.id);
  if (editing && editable)
    return (
      <form
        className="mt-1 grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const text = draft.trim();
          if (text && text !== line.text) onEdit!(line.id, text);
          setEditing(false);
        }}
      >
        <textarea
          aria-label={t.editLine}
          autoFocus
          rows={2}
          maxLength={4000}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[14px] leading-[1.5] focus:outline-none focus:ring-2 focus:ring-accent/30"
        />
        <span className="flex gap-2 text-[12px]">
          <button type="submit" className="rounded-full bg-ink px-3 py-1 font-medium text-white">
            {t.save}
          </button>
          <button
            type="button"
            onClick={() => setEditing(false)}
            className="rounded-full px-3 py-1 text-muted hover:text-ink"
          >
            {t.cancel}
          </button>
        </span>
      </form>
    );
  return (
    <p
      dir="auto"
      className={cx("mt-1 text-[14px] leading-[1.55] text-ink", line.live && "text-muted")}
    >
      {line.text}
      {editable ? (
        <button
          type="button"
          onClick={() => {
            setDraft(line.text);
            setEditing(true);
          }}
          className="ms-2 align-baseline text-[11.5px] text-subtle underline-offset-2 hover:text-ink hover:underline"
        >
          {t.edit}
        </button>
      ) : null}
    </p>
  );
}

/** Who said a line, in the fewest words: "You", "Candidate", or "Speaker?" while unknown. */
function speakerLabel(l: TranscriptLine, t: LiveStrings): string {
  if (l.pending) return t.speakerUnknown;
  if (l.who === "candidate") return t.candidate;
  if (l.who === "interviewer") return t.you;
  return t.other;
}

export function TranscriptPanel({
  lines,
  title: titleProp,
  subtitle: subtitleProp,
  footer,
  className,
  live = true,
  onSpeaker,
  onEdit,
}: {
  lines: TranscriptLine[];
  title?: string;
  subtitle?: string;
  footer?: ReactNode;
  className?: string;
  live?: boolean;
  /** Correct who said a stored line (in person, until speaker labels exist). */
  onSpeaker?: (id: string, who: "interviewer" | "candidate") => void;
  /** Correct a stored line's text. */
  onEdit?: (id: string, text: string) => void;
}) {
  const t = useLiveStrings();
  const title = titleProp ?? t.transcript;
  const subtitle = subtitleProp ?? t.transcriptSubtitle;
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [lines.length, lines.at(-1)?.text]);
  return (
    <Panel className={cx("flex min-h-0 flex-col p-5", className)} label={title}>
      <PanelHeader
        title={title}
        subtitle={subtitle}
        action={
          live ? (
            <Pill tone="green" className="shrink-0">
              {t.live}
            </Pill>
          ) : undefined
        }
      />
      <ol
        ref={list}
        aria-live="polite"
        data-lenis-prevent
        className="mt-4 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain pe-1 [scrollbar-width:thin]"
      >
        {lines.length === 0 ? (
          <li className="text-[13px] text-subtle">{t.nothingSaid}</li>
        ) : (
          lines.map((l) => (
            <motion.li
              key={l.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3 }}
              className="flex gap-3"
            >
              <Avatar name={l.name} size={30} tone={l.who === "candidate" ? 1 : 4} />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-subtle">
                  {/* One label per line: "You" or "Candidate". Where lines can be corrected,
                      the label is the control: one click says the other person said it. */}
                  {onSpeaker && !l.live && STORED.test(l.id) ? (
                    <button
                      type="button"
                      onClick={() =>
                        onSpeaker(
                          l.id,
                          !l.pending && l.who === "interviewer" ? "candidate" : "interviewer",
                        )
                      }
                      aria-label={fill(t.switchSpeaker, { who: speakerLabel(l, t) })}
                      title={fill(t.switchSpeaker, { who: speakerLabel(l, t) })}
                      className={cx(
                        "rounded-full px-2 py-0.5 text-[11.5px] font-medium transition-colors",
                        l.pending
                          ? "bg-warning-soft text-warning hover:bg-warning-soft/70"
                          : l.who === "candidate"
                            ? "bg-accent-soft text-accent-strong hover:bg-accent-soft/70"
                            : "bg-surface text-ink hover:bg-line",
                      )}
                    >
                      {speakerLabel(l, t)}
                    </button>
                  ) : (
                    <span
                      className={cx(
                        "font-medium",
                        l.who === "candidate" ? "text-accent-strong" : "text-ink",
                      )}
                    >
                      {speakerLabel(l, t)}
                    </span>
                  )}
                  <span className="tabular-nums">{mmss(l.atMs)}</span>
                  {l.note ? <span>{l.note}</span> : null}
                  {l.live ? <Voice className="ms-1" /> : null}
                </p>
                <LineText line={l} onEdit={onEdit} />
              </div>
            </motion.li>
          ))
        )}
      </ol>
      {footer}
    </Panel>
  );
}

/* ----------------------------------------------------------------------------- suggestions */

const KIND: Record<SuggestionOut["type"], { label: keyof LiveStrings; tone: Tone }> = {
  follow_up: { label: "kindFollowUp", tone: "blue" },
  verify_claim: { label: "kindVerifyClaim", tone: "amber" },
  cover_gap: { label: "kindCoverGap", tone: "violet" },
  consistency: { label: "kindConsistency", tone: "red" },
  planned: { label: "kindPlanned", tone: "grey" },
};

export type SourceLabels = {
  requirement?: (id: string) => string | undefined;
  competency?: (id: string) => string | undefined;
  planItem?: (id: string) => string | undefined;
};

export function sourceLabel(
  s: LiveSourceRef,
  labels: SourceLabels,
  t: LiveStrings = LIVE_STRINGS_EN,
): string {
  switch (s.kind) {
    case "requirement":
      return fill(t.srcRequirement, {
        label: labels.requirement?.(s.requirementId) ?? t.srcRequirementDefault,
      });
    case "competency":
      return fill(t.srcCompetency, {
        label: labels.competency?.(s.competencyId) ?? t.srcCompetencyDefault,
      });
    case "plan_item":
      return fill(t.srcPlan, { label: labels.planItem?.(s.planItemId) ?? t.srcPlanDefault });
    case "cv":
      return fill(t.srcCv, { quote: s.quote });
    case "transcript":
      return fill(t.srcTranscript, { at: mmss(s.atMs), quote: s.quote });
    case "kb_chunk":
      return fill(t.srcBank, { quote: s.quote });
    case "previous_report":
      return t.srcPrevious;
  }
}

export type SuggestionAction = "asked" | "dismissed" | "pinned";

/** Keyboard shortcuts (Req 20.1): on the focused suggestion, else the open one. */
export const SUGGESTION_KEYS: Record<string, SuggestionAction> = {
  a: "asked",
  p: "pinned",
  d: "dismissed",
};

/** True while the person types in a field: shortcuts stay out of the way. */
export function isTyping(target: EventTarget | null): boolean {
  const t = target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
}

const FOCUS = "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";

function SuggestionCard({
  s,
  open,
  labels,
  onAction,
}: {
  s: SuggestionOut;
  open: boolean;
  labels: SourceLabels;
  onAction?: (id: string, action: SuggestionAction) => void;
}) {
  const t = useLiveStrings();
  const kind = { label: t[KIND[s.type].label], tone: KIND[s.type].tone };
  const done = s.status === "asked" || s.status === "dismissed";
  return (
    <motion.article
      layout="position"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: done ? 0.55 : 1, y: 0 }}
      transition={{ duration: 0.35 }}
      className={cx(
        "rounded-[18px] border bg-white p-4",
        s.type === "consistency" ? "border-[#f6c9c4]" : "border-line/70",
        FOCUS,
      )}
      aria-label={`${kind.label}: ${s.question}`}
      data-suggestion-id={s.id}
      tabIndex={onAction && !done ? 0 : undefined}
    >
      <div className="flex items-center justify-between gap-2">
        <Pill tone={kind.tone}>{kind.label}</Pill>
        <span className="text-[11.5px] text-subtle">
          {s.status === "pinned"
            ? t.pinned
            : s.status === "asked"
              ? t.asked
              : s.status === "dismissed"
                ? t.dismissed
                : s.origin === "fallback_plan" || s.origin === "fallback_requirement"
                  ? t.fromPlan
                  : ""}
        </span>
      </div>
      {/* dir="auto": AI text follows its own direction (Arabic interviews, ADR-029). */}
      <p
        dir="auto"
        className="mt-3 text-[15px] leading-[1.45] font-medium tracking-[-0.01em] text-ink"
      >
        {s.question}
      </p>
      <p dir="auto" className="mt-1.5 text-[12.5px] leading-[1.5] text-muted">
        {s.why}
      </p>
      <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label={t.sources}>
        {s.sources.map((src, i) => (
          <li
            key={i}
            className="max-w-full truncate rounded-full border border-line bg-white px-2.5 py-1 text-[12px] text-muted"
          >
            {sourceLabel(src, labels, t)}
          </li>
        ))}
      </ul>
      {open ? (
        s.keyPoints.length ? (
          <div className="mt-3 rounded-[14px] bg-surface/70 p-3">
            <p className="text-[12px] font-medium text-ink">{t.goodAnswer}</p>
            <ul className="mt-1.5 space-y-1">
              {s.keyPoints.map((k) => (
                <li key={k.text} className="flex gap-2 text-[12.5px] leading-[1.45] text-muted">
                  <LiveIcon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink" />
                  <span dir="auto">{k.text}</span>
                </li>
              ))}
            </ul>
            {s.keyPoints.length < 3 ? (
              <p className="mt-1.5 text-[11.5px] text-subtle">{t.limitedGuidance}</p>
            ) : null}
          </div>
        ) : s.type !== "consistency" ? (
          <p className="mt-3 text-[11.5px] text-subtle">{t.limitedGuidance}</p>
        ) : null
      ) : null}
      {onAction && !done ? (
        <div className="mt-3 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onAction(s.id, "asked")}
            aria-keyshortcuts="A"
            className="flex h-8 items-center gap-1.5 rounded-full bg-ink px-3 text-[12.5px] font-medium text-white hover:bg-[#26262c] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <LiveIcon name="check" className="h-3.5 w-3.5" />
            {t.markAsked}
          </button>
          {s.status !== "pinned" ? (
            <button
              type="button"
              onClick={() => onAction(s.id, "pinned")}
              aria-keyshortcuts="P"
              className="flex h-8 items-center rounded-full border border-line/70 px-3 text-[12.5px] text-ink hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              {t.pin}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onAction(s.id, "dismissed")}
            aria-keyshortcuts="D"
            className="flex h-8 items-center rounded-full px-3 text-[12.5px] text-subtle hover:bg-surface hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {t.dismiss}
          </button>
        </div>
      ) : null}
    </motion.article>
  );
}

export function SuggestionsPanel({
  items,
  labels = {},
  onAction,
  onExplain,
  shortcuts = true,
  status,
  compact = false,
  className,
}: {
  items: SuggestionOut[];
  labels?: SourceLabels;
  onAction?: (id: string, action: SuggestionAction) => void;
  /** Term explanations (Req 22); adds the "Explain a term" field. */
  onExplain?: ExplainTerm;
  /** A, P and D on the focused (else the open) suggestion. */
  shortcuts?: boolean;
  /** The copilot's state line ("No suggestions this turn", budget spent, AI off). */
  status?: string;
  compact?: boolean;
  className?: string;
}) {
  const t = useLiveStrings();
  const visible = items.filter((s) => s.status !== "dismissed").slice(-8);
  const openIndex = visible.findIndex((x) => x.status === "shown" || x.status === "pinned");
  const list = useRef<HTMLDivElement>(null);
  // New questions are added below; bring them into view unless the interviewer is reading or
  // scrolling the list right now (shown cards never move, the view does).
  const touched = useRef(0);
  const newest = visible.at(-1)?.id;
  useEffect(() => {
    const el = list.current;
    if (!el || !newest || Date.now() - touched.current < 6_000) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [newest]);
  const keyed = useRef({ visible, openIndex, onAction });
  keyed.current = { visible, openIndex, onAction };

  useEffect(() => {
    if (!shortcuts) return;
    const onKey = (e: KeyboardEvent) => {
      const { visible, openIndex, onAction } = keyed.current;
      const action = SUGGESTION_KEYS[e.key.toLowerCase()];
      if (!onAction || !action || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const focused = (document.activeElement as HTMLElement | null)?.closest?.(
        "[data-suggestion-id]",
      );
      const id =
        focused && list.current?.contains(focused)
          ? focused.getAttribute("data-suggestion-id")
          : visible[openIndex]?.id;
      const s = visible.find((x) => x.id === id);
      if (!s || s.status === "asked" || s.status === "dismissed") return;
      if (action === "pinned" && s.status === "pinned") return;
      e.preventDefault();
      onAction(s.id, action);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcuts]);
  return (
    <Panel className={cx("flex min-h-0 flex-col p-5", className)} label={t.suggestionsTitle}>
      <PanelHeader
        title={t.suggestionsTitle}
        subtitle={t.suggestionsSubtitle}
        action={
          <span
            aria-hidden="true"
            className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-aurora text-white"
          >
            <LiveIcon name="spark" className="h-4 w-4" />
            {/* Kiroween: an echo-location ping each time a new question arrives. */}
            {newest ? (
              <motion.span
                key={newest}
                data-echo={newest}
                className="pointer-events-none absolute inset-0 rounded-full border-2 border-[#9b3bd8]"
                initial={{ scale: 1, opacity: 0.7 }}
                animate={{ scale: 2.2, opacity: 0 }}
                transition={{ duration: 1.2, ease: "easeOut" }}
              />
            ) : null}
          </span>
        }
      />
      {status ? (
        <p className="mt-3 text-[12.5px] text-muted" role="status">
          {status}
        </p>
      ) : null}
      <div
        ref={list}
        data-lenis-prevent
        onWheel={() => (touched.current = Date.now())}
        onTouchStart={() => (touched.current = Date.now())}
        onPointerDown={() => (touched.current = Date.now())}
        className="mt-4 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain pe-1 [scrollbar-width:thin]"
      >
        {visible.length === 0 ? (
          <p className="text-[13px] text-subtle">{t.suggestionsEmpty}</p>
        ) : (
          visible.map((s, i) => (
            <SuggestionCard
              key={s.id}
              s={s}
              labels={labels}
              onAction={onAction}
              open={!compact && i === openIndex}
            />
          ))
        )}
      </div>
      {onAction && shortcuts && visible.length > 0 && !compact ? (
        <p className="mt-3 hidden text-[11.5px] text-subtle md:block">
          {t.keysLabel} <kbd className="font-sans font-medium text-muted">A</kbd> {t.keyAsked} ·{" "}
          <kbd className="font-sans font-medium text-muted">P</kbd> {t.keyPin} ·{" "}
          <kbd className="font-sans font-medium text-muted">D</kbd> {t.keyDismiss}
        </p>
      ) : null}
      {onExplain && !compact ? <TermField onExplain={onExplain} className="mt-3" /> : null}
    </Panel>
  );
}

/* -------------------------------------------------------------------------------- coverage */

export type CoverageRowView = CoverageItem & { label: string; must: boolean };

function CoverageBar({ level }: { level: CoverageItem["level"] }) {
  const w = level === "covered" ? "100%" : level === "touched" ? "45%" : "0%";
  return (
    <span
      className="block h-1.5 w-full overflow-hidden rounded-full bg-ink/[0.07]"
      aria-hidden="true"
    >
      <motion.span
        className="block h-full rounded-full bg-ink"
        initial={false}
        animate={{ width: w }}
        transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
      />
    </span>
  );
}

export function CoveragePanel({
  rows,
  reminder,
  onSet,
  className,
}: {
  rows: CoverageRowView[];
  reminder?: string | null;
  onSet?: (row: CoverageRowView, state: "covered" | "not_covered" | "auto") => void;
  className?: string;
}) {
  const t = useLiveStrings();
  const covered = rows.filter((r) => r.level === "covered").length;
  const levelLabel = (l: CoverageItem["level"]) =>
    l === "covered" ? t.covered : l === "touched" ? t.touched : t.notYet;
  return (
    <Panel className={cx("p-5", className)} label={t.coverage}>
      <PanelHeader
        title={t.coverage}
        subtitle={
          rows.length ? fill(t.coveredOf, { covered, total: rows.length }) : t.noRequirements
        }
        action={
          rows.length ? (
            <span className="text-[26px] leading-none font-light tabular-nums">
              {Math.round((covered / rows.length) * 100)}%
            </span>
          ) : undefined
        }
      />
      <ul className="mt-4 space-y-3.5">
        {rows.map((r) => (
          <li key={r.targetId}>
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[13px]">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate text-ink">{r.label}</span>
                {r.must ? (
                  <span className="shrink-0 rounded-full bg-ink/[0.06] px-1.5 py-0.5 text-[10.5px] text-muted">
                    {t.must}
                  </span>
                ) : null}
              </span>
              {onSet ? (
                <button
                  type="button"
                  onClick={() =>
                    onSet(
                      r,
                      r.source === "manual"
                        ? "auto"
                        : r.level === "covered"
                          ? "not_covered"
                          : "covered",
                    )
                  }
                  className="shrink-0 rounded-full px-1.5 text-[12px] text-subtle hover:bg-surface hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                  title={r.source === "manual" ? t.setByYou : t.setYourself}
                >
                  {levelLabel(r.level)}
                  {r.source === "manual" ? t.byYou : ""}
                </button>
              ) : (
                <span className="shrink-0 text-[12px] text-subtle">{levelLabel(r.level)}</span>
              )}
            </div>
            <CoverageBar level={r.level} />
          </li>
        ))}
      </ul>
      {reminder ? (
        <p
          className="mt-4 rounded-[14px] bg-[#fff3df] px-3 py-2 text-[12.5px] text-[#8a5300]"
          role="status"
        >
          {reminder}
        </p>
      ) : null}
    </Panel>
  );
}

/* --------------------------------------------------------------------------------- persona */

export function PersonaCard({
  name,
  role,
  seniority,
  background,
  weakSpots,
  className,
  action,
}: {
  name: string;
  role: string;
  seniority: string;
  background: string;
  weakSpots: string[];
  className?: string;
  /** E.g. "View CV": shown under the background. */
  action?: ReactNode;
}) {
  const t = useLiveStrings();
  return (
    <Panel className={cx("p-5", className)} label={t.persona}>
      <div className="flex items-center gap-3">
        <Avatar name={name} size={46} tone={1} />
        <div className="min-w-0">
          <p className="truncate text-[16px] font-medium tracking-[-0.01em]">{name}</p>
          <p className="truncate text-[12.5px] text-subtle">
            {seniority} · {role}
          </p>
        </div>
      </div>
      <Pill tone="violet" className="mt-3">
        {t.persona}
      </Pill>
      <p className="mt-3 text-[13px] leading-[1.55] text-muted">{background}</p>
      {action ? <div className="mt-3">{action}</div> : null}
      {weakSpots.length ? (
        <>
          <p className="mt-4 text-[12px] font-medium text-ink">{t.weakSpots}</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {weakSpots.map((w) => (
              <li
                key={w}
                className="rounded-full border border-line/70 bg-white px-2.5 py-1 text-[12px] text-muted"
              >
                {w}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </Panel>
  );
}

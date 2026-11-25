"use client";

import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { defaultLabel } from "@/i18n/labels";
import type { StageRef } from "@/lib/views/candidates";
import { Icon, type IconName } from "../icons";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { StageChip } from "./kit";

/** Icons for the default stage keys; stages a workspace adds get a neutral one. */
const ICONS: Record<string, IconName> = {
  applied: "doc",
  screening: "search",
  interview: "candidates",
  assessment: "scale",
  offer: "reports",
  hired: "check",
};

/**
 * Stage progress (designs/ Sakrome): done = filled, current = ring, next = muted.
 * `stages` are the workspace's active and hired stages in order; a closed outcome (Not
 * selected, Withdrawn) is shown as a chip next to the steps instead of a step.
 */
export function StageStepper({
  stages,
  current,
  dates,
  days,
}: {
  stages: StageRef[];
  /** The application's stage (may be a closed outcome that isn't in `stages`). */
  current: StageRef & { position: number };
  /** ISO dates the application reached each stage, by stage ID. */
  dates: Record<string, string>;
  days: number;
}) {
  const t = useTranslations("stepper");
  const td = useTranslations("defaults");
  const locale = useLocale();
  const dateFmt = new Intl.DateTimeFormat(locale === "en" ? undefined : locale, {
    month: "short",
    day: "numeric",
  });
  const closed = current.kind === "closed";
  // For a closed application, show progress up to the furthest stage it reached.
  const reached = stages.reduce((last, s, i) => (dates[s.id] ? i : last), -1);
  const index = closed ? reached : stages.findIndex((s) => s.id === current.id);
  const scroller = useRef<HTMLDivElement>(null);
  // On narrow screens the steps scroll sideways: bring the current stage into view.
  useEffect(() => {
    const el = scroller.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const step = el.scrollWidth / stages.length;
    el.scrollLeft = Math.max(0, step * (index + 0.5) - el.clientWidth / 2);
  }, [index, stages.length]);
  return (
    <div className="flex flex-col gap-4 rounded-[20px] border border-line/70 bg-white/70 p-4 sm:flex-row sm:items-center">
      <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]">
        <ol
          className="relative grid"
          style={{
            gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))`,
            minWidth: `${stages.length * 94}px`,
          }}
        >
          {stages.map((s, i) => {
            const done = i < index || (closed && i === index);
            const now = !closed && i === index;
            return (
              <li key={s.id} className="relative flex flex-col items-center text-center">
                {i > 0 ? (
                  <span className="absolute start-[-50%] end-1/2 top-[17px] h-[2px] bg-line">
                    <motion.span
                      className="block h-full origin-left bg-accent rtl:origin-right"
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: i <= index ? 1 : 0 }}
                      transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.15 + i * 0.18 }}
                    />
                  </span>
                ) : null}
                <motion.span
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.4, ease: EASE_OUT, delay: 0.1 + i * 0.18 }}
                  className={cx(
                    "relative flex h-9 w-9 items-center justify-center rounded-full border-2",
                    done && "border-accent bg-accent text-white",
                    now && "border-accent bg-white text-accent ring-4 ring-accent-soft",
                    !done && !now && "border-line bg-white text-subtle",
                  )}
                >
                  <Icon name={ICONS[s.key] ?? "check"} className="h-4 w-4" />
                </motion.span>
                <span
                  className={cx(
                    "mt-2.5 text-[12.5px]",
                    now ? "font-medium text-accent-strong" : done ? "text-ink" : "text-subtle",
                  )}
                >
                  {defaultLabel(td, "stage", s.label)}
                </span>
                <span className="mt-0.5 text-[11px] text-subtle">
                  {dates[s.id] ? dateFmt.format(new Date(dates[s.id]!)) : " "}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      {closed ? (
        <div className="shrink-0 rounded-2xl bg-surface px-6 py-4 text-center">
          <StageChip stage={current} />
          <p className="mt-2 text-[11.5px] text-muted">{t("daysAgo", { n: days })}</p>
        </div>
      ) : (
        <div className="shrink-0 rounded-2xl bg-accent-soft px-6 py-4 text-center">
          <p className="text-[26px] leading-none font-medium tracking-[-0.03em]">
            {t("days", { n: days })}
          </p>
          <p className="mt-1.5 text-[11.5px] text-muted">{t("inStage")}</p>
        </div>
      )}
    </div>
  );
}

"use client";

import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import { STAGES, type Stage } from "@/lib/demo/app-data";
import { Icon, type IconName } from "../icons";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";

const ICONS: Record<Stage, IconName> = {
  applied: "doc",
  screening: "search",
  interview: "candidates",
  assessment: "scale",
  offer: "reports",
  hired: "check",
};

/** Stage progress (designs/ Sakrome): done = filled, current = ring, next = muted. */
export function StageStepper({
  stage,
  dates,
  days,
}: {
  stage: Stage;
  dates: Partial<Record<Stage, string>>;
  days: number;
}) {
  const current = STAGES.findIndex((s) => s.id === stage);
  const scroller = useRef<HTMLDivElement>(null);
  // On narrow screens the steps scroll sideways: bring the current stage into view.
  useEffect(() => {
    const el = scroller.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const step = el.scrollWidth / STAGES.length;
    el.scrollLeft = Math.max(0, step * (current + 0.5) - el.clientWidth / 2);
  }, [current]);
  return (
    <div className="flex flex-col gap-4 rounded-[20px] border border-line/70 bg-white/70 p-4 sm:flex-row sm:items-center">
      <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]">
        <ol className="relative grid min-w-[560px] grid-cols-6">
          {STAGES.map((s, i) => {
            const done = i < current;
            const now = i === current;
            return (
              <li key={s.id} className="relative flex flex-col items-center text-center">
                {i > 0 ? (
                  <span className="absolute top-[17px] right-1/2 left-[-50%] h-[2px] bg-line">
                    <motion.span
                      className="block h-full origin-left bg-accent"
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: i <= current ? 1 : 0 }}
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
                  <Icon name={ICONS[s.id]} className="h-4 w-4" />
                </motion.span>
                <span
                  className={cx(
                    "mt-2.5 text-[12.5px]",
                    now ? "font-medium text-accent-strong" : done ? "text-ink" : "text-subtle",
                  )}
                >
                  {s.label}
                </span>
                <span className="mt-0.5 text-[11px] text-subtle">{dates[s.id] ?? " "}</span>
              </li>
            );
          })}
        </ol>
      </div>
      <div className="shrink-0 rounded-2xl bg-accent-soft px-6 py-4 text-center">
        <p className="text-[26px] leading-none font-medium tracking-[-0.03em]">
          {days} {days === 1 ? "day" : "days"}
        </p>
        <p className="mt-1.5 text-[11.5px] text-muted">in current stage</p>
      </div>
    </div>
  );
}

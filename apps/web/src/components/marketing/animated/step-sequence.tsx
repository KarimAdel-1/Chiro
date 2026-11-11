"use client";

import { AnimatePresence, motion, useInView } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { EASE_OUT } from "../../motion/reveal";
import { cx } from "../../ui";

/**
 * "How it works" as a living sequence (no numbering): steps on the left with a progress bar that
 * fills while each step plays; the scene on the right animates that step. Auto-advances while in
 * view; clicking a step jumps to it.
 */
export function StepSequence({
  steps,
  scene,
  duration = 4200,
}: {
  steps: { title: string; body: string }[];
  /** Renders the animated scene for the active step. */
  scene: (step: number) => ReactNode;
  duration?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { amount: 0.35 });
  const [active, setActive] = useState(0);
  const [cycle, setCycle] = useState(0); // restarts the progress bar on manual selection

  useEffect(() => {
    if (!inView) return;
    const t = window.setTimeout(() => setActive((a) => (a + 1) % steps.length), duration);
    return () => window.clearTimeout(t);
  }, [active, cycle, inView, duration, steps.length]);

  return (
    <div ref={ref} className="grid items-center gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
      <ul className="space-y-2">
        {steps.map((s, i) => {
          const on = i === active;
          return (
            <li key={s.title}>
              <button
                type="button"
                onClick={() => {
                  setActive(i);
                  setCycle((c) => c + 1);
                }}
                aria-pressed={on}
                className={cx(
                  "w-full rounded-2xl px-5 py-4 text-left transition-colors duration-500",
                  on ? "bg-surface-raised" : "hover:bg-surface-raised/60",
                )}
              >
                <span
                  className={cx(
                    "block text-[17px] font-medium tracking-[-0.02em] transition-colors",
                    on ? "text-ink" : "text-subtle",
                  )}
                >
                  {s.title}
                </span>
                <AnimatePresence initial={false}>
                  {on ? (
                    <motion.span
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.45, ease: EASE_OUT }}
                      className="block overflow-hidden"
                    >
                      <span className="block pt-1.5 text-[14px] leading-relaxed text-muted">
                        {s.body}
                      </span>
                    </motion.span>
                  ) : null}
                </AnimatePresence>
                <span className="mt-3 block h-[2px] overflow-hidden rounded-full bg-line">
                  {on ? (
                    <motion.span
                      key={`${active}-${cycle}-${inView}`}
                      className="bg-aurora block h-full origin-left"
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: inView ? 1 : 0 }}
                      transition={{ duration: duration / 1000, ease: "linear" }}
                    />
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="relative min-h-[400px] overflow-hidden rounded-[28px] bg-[radial-gradient(70%_70%_at_100%_0%,rgb(178_140_255/0.35),transparent_65%),radial-gradient(60%_60%_at_0%_100%,rgb(255_196_110/0.4),transparent_65%),linear-gradient(140deg,#fbf8f3,#f4f1fb)] p-6 sm:p-10">
        <AnimatePresence mode="wait">
          <motion.div
            key={active}
            initial={{ opacity: 0, y: 16, filter: "blur(6px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -12, filter: "blur(6px)" }}
            transition={{ duration: 0.5, ease: EASE_OUT }}
            className="flex min-h-[340px] items-center justify-center"
          >
            <div className="w-full max-w-[460px]">{scene(active)}</div>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

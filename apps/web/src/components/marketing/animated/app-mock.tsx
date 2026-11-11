"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";
import { Pill, scoreTone, type Tone } from "../../app/kit";
import { ScoreRing } from "../../app/score-ring";
import { Icon, type IconName } from "../../icons";
import { EASE_OUT } from "../../motion/reveal";
import { cx } from "../../ui";
import { Avatar } from "./kit";

/**
 * Marketing mockups built from the real /app building blocks (Pill, ScoreRing, Avatar and the
 * frosted panel with its header and round action), so the website shows the product as it is.
 * Everything here is decorative: no buttons or links, `aria-hidden` on the outer panel.
 */

export { Avatar, Pill, ScoreRing, scoreTone, type Tone };

export function MockPanel({
  title,
  subtitle,
  icon = "arrowUpRight",
  right,
  children,
  className,
}: {
  title?: string;
  subtitle?: string;
  icon?: IconName | null;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cx(
        "rounded-[22px] border border-white/90 bg-white/80 p-4 text-left backdrop-blur-xl sm:p-5",
        className,
      )}
    >
      {title ? (
        <div className="mb-3.5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[14.5px] font-medium tracking-[-0.01em] text-ink">{title}</p>
            {subtitle ? <p className="mt-0.5 text-[11px] text-subtle">{subtitle}</p> : null}
          </div>
          {right ??
            (icon ? (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line/70 bg-white text-ink">
                <Icon name={icon} className="h-3.5 w-3.5" />
              </span>
            ) : null)}
        </div>
      ) : null}
      {children}
    </div>
  );
}

/** Inner white row/card used inside panels (app: `rounded-[20px] bg-white/85`). */
export function MockCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-[16px] bg-white/90 p-3", className)}>{children}</div>;
}

/** Pill buttons as in the app: ink primary, white secondary. Decorative only. */
export function MockButton({
  children,
  variant = "primary",
  icon,
  className,
}: {
  children: ReactNode;
  variant?: "primary" | "secondary";
  icon?: IconName;
  className?: string;
}) {
  return (
    <span
      className={cx(
        "inline-flex h-8 items-center justify-center gap-1.5 rounded-full px-3.5 text-[11.5px] font-medium whitespace-nowrap",
        variant === "primary" ? "bg-ink text-white" : "border border-line bg-white text-ink",
        className,
      )}
    >
      {icon ? <Icon name={icon} className="h-3.5 w-3.5" /> : null}
      {children}
    </span>
  );
}

export const LEVELS = ["Below", "Partially meets", "Meets", "Exceeds", "Not assessed"] as const;
export type MockLevel = (typeof LEVELS)[number];

/**
 * The report-review level picker: the proposed level has a dashed accent outline, the confirmed
 * one is an ink pill that slides in (layoutId) when it changes.
 */
export function LevelPicker({
  id,
  proposed,
  value,
  compact = false,
}: {
  id: string;
  proposed: MockLevel;
  value: MockLevel | null;
  compact?: boolean;
}) {
  const levels = compact ? LEVELS.filter((l) => l !== "Not assessed") : LEVELS;
  return (
    <div className="flex flex-wrap gap-1">
      {levels.map((l) => {
        const on = value === l;
        return (
          <span
            key={l}
            className={cx(
              "relative inline-flex h-7 items-center rounded-full px-2.5 text-[10.5px]",
              on
                ? "text-white"
                : cx(
                    "border bg-white text-muted",
                    l === proposed ? "border-dashed border-accent/50" : "border-line/70",
                  ),
            )}
          >
            {on ? (
              <motion.span
                layoutId={`mock-lvl-${id}`}
                className="absolute inset-0 rounded-full bg-ink"
                transition={{ type: "spring", stiffness: 420, damping: 34 }}
              />
            ) : null}
            <span className="relative">{l}</span>
          </span>
        );
      })}
    </div>
  );
}

/** Score chip as in the candidates table. */
export function ScorePill({ value }: { value: number | null }) {
  return value === null ? (
    <Pill tone="grey" dot={false}>
      Insufficient evidence
    </Pill>
  ) : (
    <Pill tone={scoreTone(value)}>{value}</Pill>
  );
}

/** Staggered entrance for rows inside a mockup (plays when the mockup scrolls into view). */
export const enter = (i: number, base = 0.15, step = 0.12) => ({
  initial: { opacity: 0, y: 8 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true },
  transition: { duration: 0.5, ease: EASE_OUT, delay: base + i * step },
});

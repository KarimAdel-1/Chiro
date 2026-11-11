"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";
import { Icon, type IconName } from "../../icons";
import { CountUp } from "../../motion/count-up";
import { EASE_OUT } from "../../motion/reveal";
import { cx } from "../../ui";

/**
 * Product-UI kit for marketing visuals, matching designs/ (TalentsPro, Flowbit, Sakrome):
 * frosted rounded panels with a quiet header and a round action button, big light numbers,
 * pill tabs, soft status chips with a dot, gradient-initial avatars.
 */

export function Frame({
  title,
  subtitle,
  action = "arrowUpRight",
  children,
  className,
  bodyClassName,
}: {
  title: string;
  subtitle?: string;
  action?: IconName | null;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cx(
        "overflow-hidden rounded-[22px] border border-white/90 bg-white/80 backdrop-blur-xl",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-4">
        <div>
          <p className="text-[14.5px] font-medium tracking-[-0.01em] text-ink">{title}</p>
          {subtitle ? <p className="mt-0.5 text-[11px] text-subtle">{subtitle}</p> : null}
        </div>
        {action ? (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line/70 bg-white text-ink">
            <Icon name={action} className="h-3.5 w-3.5" />
          </span>
        ) : null}
      </div>
      <div className={cx("px-5 pt-3 pb-5", bodyClassName)}>{children}</div>
    </div>
  );
}

const AVATAR_TONES = [
  "from-[#ffd29a] to-[#ff9f7a] text-[#7a3412]",
  "from-[#d9ccff] to-[#a98bff] text-[#3f2596]",
  "from-[#bdf0d8] to-[#7fd6b0] text-[#145c3e]",
  "from-[#ffd0ea] to-[#ff94c8] text-[#7d1550]",
  "from-[#c9dcff] to-[#8fb2ff] text-[#1d3f8f]",
];

export function Avatar({ name, size = 30, tone }: { name: string; size?: number; tone?: number }) {
  const initials = name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("");
  const t = tone ?? [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_TONES.length;
  return (
    <span
      className={cx(
        "flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br font-semibold",
        AVATAR_TONES[t],
      )}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
    >
      {initials}
    </span>
  );
}

const CHIP = {
  green: "bg-[#e7f6ee] text-[#11743d] [--dot:#22a35a]",
  amber: "bg-[#fff3df] text-[#8a5300] [--dot:#e3a21a]",
  red: "bg-[#fdecea] text-[#b42318] [--dot:#e2483d]",
  violet: "bg-[#f0ebff] text-[#4c22c9] [--dot:#7b5cf0]",
  grey: "bg-[#f1f1ee] text-[#545862] [--dot:#9a9ca3]",
} as const;

export function Chip({
  tone = "grey",
  children,
  dot = true,
}: {
  tone?: keyof typeof CHIP;
  children: ReactNode;
  dot?: boolean;
}) {
  return (
    <span
      className={cx(
        "inline-flex w-fit items-center gap-1.5 justify-self-start rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap",
        CHIP[tone],
      )}
    >
      {dot ? <span className="h-1.5 w-1.5 rounded-full bg-[var(--dot)]" /> : null}
      {children}
    </span>
  );
}

export function Tabs({ items, active = 0 }: { items: string[]; active?: number }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((t, i) => (
        <span
          key={t}
          className={cx(
            "rounded-full px-3.5 py-1.5 text-[11.5px] font-medium",
            i === active ? "bg-ink text-white" : "bg-white/80 text-muted",
          )}
        >
          {t}
        </span>
      ))}
    </div>
  );
}

/** Big, light number with a small label underneath (as in the designs' header stats). */
export function Stat({
  value,
  label,
  icon,
  suffix = "",
  delay = 0,
}: {
  value: number;
  label: string;
  icon?: IconName;
  suffix?: string;
  delay?: number;
}) {
  return (
    <div>
      <p className="text-[34px] leading-none font-light tracking-[-0.04em] text-ink">
        <CountUp to={value} suffix={suffix} duration={1.8} delay={delay} />
      </p>
      <p className="mt-1.5 flex items-center gap-1 text-[11px] text-subtle">
        {icon ? <Icon name={icon} className="h-3 w-3" /> : null}
        {label}
      </p>
    </div>
  );
}

/** Thin progress bar that fills on view. */
export function Bar({
  value,
  tone = "ink",
  delay = 0,
}: {
  value: number;
  tone?: "ink" | "aurora" | "violet";
  delay?: number;
}) {
  return (
    <span className="block h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
      <motion.span
        className={cx(
          "block h-full rounded-full",
          tone === "ink" && "bg-ink",
          tone === "aurora" && "bg-ink",
          tone === "violet" && "bg-ink",
        )}
        initial={{ width: 0 }}
        whileInView={{ width: `${value}%` }}
        viewport={{ once: true }}
        transition={{ duration: 1.2, ease: EASE_OUT, delay }}
      />
    </span>
  );
}

/** Staggered row entrance used across the kit. */
export const rowIn = (i: number, base = 0.15) => ({
  initial: { opacity: 0, y: 10 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true },
  transition: { duration: 0.5, ease: EASE_OUT, delay: base + i * 0.09 },
});

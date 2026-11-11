"use client";

import { motion, type TargetAndTransition, type Transition } from "motion/react";
import { Icon, type IconName } from "../../icons";
import { FadeItem, Stagger } from "../../motion/reveal";
import { cx } from "../../ui";

/**
 * Capability bento: varied tile sizes, each tile with a looping micro-animation that matches its
 * icon (an upload arrow rising, a clock hand turning, a lock clicking shut, a check redrawing…).
 */

const loop = (duration: number, extra: Transition = {}): Transition => ({
  duration,
  repeat: Infinity,
  ease: "easeInOut",
  ...extra,
});

const ICON_MOTION: Partial<
  Record<IconName, { animate: TargetAndTransition; transition: Transition }>
> = {
  upload: { animate: { y: [4, -4, 4] }, transition: loop(1.8) },
  spark: { animate: { scale: [1, 1.25, 1], rotate: [0, 18, 0] }, transition: loop(2.2) },
  lock: { animate: { y: [-2, 1, -2] }, transition: loop(1.6) },
  shield: { animate: { scale: [1, 1.08, 1] }, transition: loop(2) },
  bolt: { animate: { opacity: [1, 0.35, 1] }, transition: loop(1.2) },
  eye: { animate: { scaleY: [1, 1, 0.1, 1] }, transition: loop(3, { times: [0, 0.8, 0.88, 1] }) },
  scale: { animate: { rotate: [-8, 8, -8] }, transition: loop(2.6) },
  search: { animate: { x: [-6, 6, -6], y: [0, -3, 0] }, transition: loop(2.4) },
  team: { animate: { x: [-3, 3, -3] }, transition: loop(2.2) },
  quote: { animate: { y: [0, -3, 0], rotate: [0, -6, 0] }, transition: loop(2) },
  video: { animate: { scale: [1, 1.06, 1] }, transition: loop(1.4) },
  filter: { animate: { scaleX: [1, 0.7, 1] }, transition: loop(1.8) },
  roles: { animate: { y: [0, -3, 0] }, transition: loop(2) },
  reports: { animate: { rotate: [0, -4, 4, 0] }, transition: loop(2.4) },
  doc: { animate: { rotate: [0, -4, 4, 0] }, transition: loop(2.4) },
};

function Glyph({ icon }: { icon: IconName }) {
  const m = ICON_MOTION[icon];
  return (
    <span className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-white/90 bg-white text-ink">
      {icon === "clock" ? <ClockGlyph /> : null}
      {icon === "check" ? <CheckGlyph /> : null}
      {icon === "mic" ? <SoundGlyph /> : null}
      {icon !== "clock" && icon !== "check" && icon !== "mic" ? (
        <motion.span
          animate={m?.animate ?? { y: [0, -3, 0] }}
          transition={m?.transition ?? loop(2.4)}
        >
          <Icon name={icon} className="h-6 w-6" />
        </motion.span>
      ) : null}
      {icon === "shield" || icon === "lock" ? (
        <motion.span
          className="absolute inset-0 rounded-2xl border-2 border-[#8b6cf0]"
          animate={{ scale: [1, 1.35], opacity: [0.5, 0] }}
          transition={loop(1.8, { ease: "easeOut" })}
        />
      ) : null}
    </span>
  );
}

function ClockGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none">
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.6" />
      <motion.line
        x1="12"
        y1="12"
        x2="12"
        y2="6.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        style={{ originX: "12px", originY: "12px" }}
        animate={{ rotate: 360 }}
        transition={{ duration: 3, repeat: Infinity, ease: "linear" }}
      />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
    </svg>
  );
}

function CheckGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none">
      <motion.path
        d="M5 12.5l4.5 4.5L19 7.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        animate={{ pathLength: [0, 1, 1, 0] }}
        transition={{ duration: 2.4, repeat: Infinity, times: [0, 0.4, 0.8, 1], ease: "easeInOut" }}
      />
    </svg>
  );
}

function SoundGlyph() {
  return (
    <span className="flex h-6 items-center gap-[3px]">
      {[0, 1, 2, 3, 4].map((i) => (
        <motion.span
          key={i}
          className="w-[3px] rounded-full bg-ink"
          animate={{ height: [6, 18 - (i % 2) * 6, 6] }}
          transition={{
            duration: 0.9 + i * 0.12,
            repeat: Infinity,
            ease: "easeInOut",
            delay: i * 0.1,
          }}
        />
      ))}
    </span>
  );
}

const TINTS = [
  "bg-[radial-gradient(80%_100%_at_100%_0%,rgb(255_196_110/0.55),transparent_70%),linear-gradient(140deg,#fff8ef,#fbf3f8)]",
  "bg-[radial-gradient(80%_100%_at_0%_0%,rgb(178_140_255/0.45),transparent_70%),linear-gradient(140deg,#f7f3ff,#f3f6ff)]",
  "bg-[radial-gradient(80%_100%_at_100%_100%,rgb(140_220_190/0.45),transparent_70%),linear-gradient(140deg,#f1fbf6,#f4f6ff)]",
  "bg-[radial-gradient(80%_100%_at_0%_100%,rgb(255_143_214/0.4),transparent_70%),linear-gradient(140deg,#fff3f9,#f6f1ff)]",
  "bg-[radial-gradient(80%_100%_at_50%_0%,rgb(150_168_255/0.45),transparent_70%),linear-gradient(140deg,#f2f5ff,#f7f2ff)]",
  "bg-[radial-gradient(80%_100%_at_100%_50%,rgb(255_214_110/0.45),transparent_70%),linear-gradient(140deg,#fffaee,#f6f4ef)]",
];

// Row pattern: wide+narrow, narrow+wide, half+half.
const SPANS = [
  "lg:col-span-4",
  "lg:col-span-2",
  "lg:col-span-2",
  "lg:col-span-4",
  "lg:col-span-3",
  "lg:col-span-3",
];

export function CapabilityBento({
  items,
}: {
  items: { icon: IconName; title: string; body: string }[];
}) {
  return (
    <Stagger className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6" stagger={0.07}>
      {items.map((c, i) => (
        <FadeItem
          key={c.title}
          className={cx(
            "group overflow-hidden rounded-[24px] border border-white/90 bg-white/75 backdrop-blur-xl",
            SPANS[i % SPANS.length],
          )}
        >
          <div className={cx("flex h-36 items-center justify-center", TINTS[i % TINTS.length])}>
            <Glyph icon={c.icon} />
          </div>
          <div className="p-6">
            <h3 className="text-[16px] font-medium tracking-[-0.01em]">{c.title}</h3>
            <p className="mt-1.5 text-[14px] leading-relaxed text-muted">{c.body}</p>
          </div>
        </FadeItem>
      ))}
    </Stagger>
  );
}

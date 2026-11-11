"use client";

import { motion, type Variants } from "motion/react";
import type { ElementType, ReactNode } from "react";
import { cx } from "../ui";

/**
 * Shared motion vocabulary (designs/landing video). Every page uses these, so timing and easing
 * stay consistent:
 *   RevealWords: words sharpen from blurred grey to ink, left to right (hero headline).
 *   RevealLines: each line rises out of a mask (section titles).
 *   FadeIn: content lifts in with a slight blur (paragraphs, cards, visuals).
 * Always animated, whatever the OS motion setting (motion policy, motion-preference.tsx).
 */

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

// Trigger when 20% of the element is visible (works for content at the very end of the page too).
const VIEWPORT = { once: true, amount: 0.2 } as const;

// motion.create() must not run during render (it would remount and replay every time), so the
// motion version of each tag is created once and cached. Typed as a motion <div>: the props we
// pass (className, variants, initial/animate) are the same for every HTML tag we use.
type MotionEl = typeof motion.div;
const motionTags = new Map<ElementType, MotionEl>();
function motionTag(tag: ElementType): MotionEl {
  let c = motionTags.get(tag);
  if (!c) {
    c = motion.create(tag as "div") as unknown as MotionEl;
    motionTags.set(tag, c);
  }
  return c;
}

type Trigger = "mount" | "view";

function triggerProps(trigger: Trigger) {
  return trigger === "mount"
    ? { initial: "hidden" as const, animate: "show" as const }
    : { initial: "hidden" as const, whileInView: "show" as const, viewport: VIEWPORT };
}

export function RevealWords({
  text,
  as: Tag = "h1",
  className,
  delay = 0,
  stagger = 0.07,
  trigger = "mount",
}: {
  text: string;
  as?: ElementType;
  className?: string;
  delay?: number;
  stagger?: number;
  trigger?: Trigger;
}) {
  const words = text.split(" ");
  const container: Variants = {
    hidden: {},
    show: { transition: { staggerChildren: stagger, delayChildren: delay } },
  };
  const word: Variants = {
    hidden: { opacity: 0.08, filter: "blur(10px)", y: "0.18em" },
    show: {
      opacity: 1,
      filter: "blur(0px)",
      y: "0em",
      transition: { duration: 0.9, ease: EASE_OUT },
    },
  };
  const MotionTag = motionTag(Tag);
  return (
    <MotionTag className={className} variants={container} {...triggerProps(trigger)}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {words.map((w, i) => (
          <motion.span
            key={`${w}-${i}`}
            variants={word}
            className="inline-block will-change-transform"
          >
            {w}
            {i < words.length - 1 ? " " : ""}
          </motion.span>
        ))}
      </span>
    </MotionTag>
  );
}

export function RevealLines({
  lines,
  as: Tag = "h2",
  className,
  delay = 0,
  trigger = "view",
}: {
  lines: ReactNode[];
  as?: ElementType;
  className?: string;
  delay?: number;
  trigger?: Trigger;
}) {
  const container: Variants = {
    hidden: {},
    show: { transition: { staggerChildren: 0.12, delayChildren: delay } },
  };
  const line: Variants = {
    hidden: { y: "105%" },
    show: { y: "0%", transition: { duration: 0.95, ease: EASE_OUT } },
  };
  const MotionTag = motionTag(Tag);
  const allText = lines.every((l) => typeof l === "string") ? (lines as string[]).join(" ") : null;
  return (
    <MotionTag className={className} variants={container} {...triggerProps(trigger)}>
      {/* Screen readers get the title once; both visual versions below are hidden from them. */}
      {allText ? <span className="sr-only">{allText}</span> : null}
      {/* Small screens: designed line breaks would strand words, so the title flows naturally
          and rises as one block. */}
      <span
        aria-hidden={allText ? true : undefined}
        className="block overflow-hidden pb-[0.08em] sm:hidden"
      >
        <motion.span variants={line} className="block will-change-transform">
          {lines.map((l, i) => (
            <span key={i}>
              {l}
              {i < lines.length - 1 ? " " : ""}
            </span>
          ))}
        </motion.span>
      </span>
      {/* From sm up: each designed line rises out of its own mask (designs/landing). */}
      <span aria-hidden={allText ? true : undefined} className="hidden sm:block">
        {lines.map((l, i) => (
          <span key={i} className="block overflow-hidden pb-[0.08em]">
            <motion.span variants={line} className="block will-change-transform">
              {l}
            </motion.span>
          </span>
        ))}
      </span>
    </MotionTag>
  );
}

export function FadeIn({
  children,
  className,
  delay = 0,
  y = 18,
  trigger = "view",
  as: Tag = "div",
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  y?: number;
  trigger?: Trigger;
  as?: ElementType;
}) {
  const variants: Variants = {
    hidden: { opacity: 0, y, filter: "blur(6px)" },
    show: {
      opacity: 1,
      y: 0,
      filter: "blur(0px)",
      transition: { duration: 0.85, ease: EASE_OUT, delay },
    },
  };
  const MotionTag = motionTag(Tag);
  return (
    <MotionTag className={cx(className)} variants={variants} {...triggerProps(trigger)}>
      {children}
    </MotionTag>
  );
}

/** Staggered group: direct children wrapped in <FadeItem> animate one after another. */
export function Stagger({
  children,
  className,
  stagger = 0.12,
  delay = 0,
  as: Tag = "div",
}: {
  children: ReactNode;
  className?: string;
  stagger?: number;
  delay?: number;
  as?: ElementType;
}) {
  const MotionTag = motionTag(Tag);
  return (
    <MotionTag
      className={className}
      variants={{
        hidden: {},
        show: { transition: { staggerChildren: stagger, delayChildren: delay } },
      }}
      {...triggerProps("view")}
    >
      {children}
    </MotionTag>
  );
}

export function FadeItem({
  children,
  className,
  as: Tag = "div",
}: {
  children: ReactNode;
  className?: string;
  as?: ElementType;
}) {
  const MotionTag = motionTag(Tag);
  return (
    <MotionTag
      className={className}
      variants={{
        hidden: { opacity: 0, y: 24, filter: "blur(8px)" },
        show: {
          opacity: 1,
          y: 0,
          filter: "blur(0px)",
          transition: { duration: 0.9, ease: EASE_OUT },
        },
      }}
    >
      {children}
    </MotionTag>
  );
}

"use client";

import { motion, useScroll, useTransform } from "motion/react";
import { useId, type RefObject } from "react";
import { cx } from "../ui";
import { EASE_OUT } from "./reveal";

/**
 * The hero "light ribbon" (designs/landing): a diagonal band of warm light with a magenta →
 * violet fold at its base. Draws in from the bottom, breathes slowly, and (with `scrollTarget`)
 * drifts up and fades as that section scrolls away. Pure SVG, our own drawing, decorative only.
 */
export function Ribbon({
  scrollTarget,
  className,
  delay = 0.2,
  trigger = "mount",
}: {
  scrollTarget?: RefObject<HTMLElement | null>;
  className?: string;
  delay?: number;
  /** "mount" for the hero; "view" draws in when scrolled into view (closing CTA). */
  trigger?: "mount" | "view";
}) {
  const id = useId().replace(/:/g, "");
  const parallax = Boolean(scrollTarget);
  const { scrollYProgress } = useScroll({
    target: scrollTarget,
    offset: ["start start", "end start"],
  });
  const y = useTransform(scrollYProgress, [0, 1], [0, parallax ? -260 : 0]);
  const x = useTransform(scrollYProgress, [0, 1], [0, parallax ? 120 : 0]);
  const opacity = useTransform(scrollYProgress, [0, 0.85], [1, parallax ? 0.15 : 1]);

  const shown = { opacity: 1, clipPath: "inset(0% 0% 0% 0%)", y: 0 };
  const reveal =
    trigger === "mount"
      ? { animate: shown }
      : { whileInView: shown, viewport: { once: true, margin: "0px 0px -20% 0px" } };

  return (
    <motion.div
      aria-hidden="true"
      style={{ y, x, opacity }}
      className={cx("pointer-events-none absolute inset-0", className)}
    >
      <motion.div
        className="absolute inset-0"
        initial={{ opacity: 0, clipPath: "inset(100% 0% 0% 0%)", y: 80 }}
        {...reveal}
        transition={{ duration: 2.1, ease: EASE_OUT, delay }}
      >
        <svg
          viewBox="0 0 1000 640"
          preserveAspectRatio="xMidYMax slice"
          className="h-full w-full animate-[ribbon-breathe_14s_ease-in-out_infinite_alternate]"
        >
          <defs>
            <linearGradient
              id={`band-${id}`}
              x1="250"
              y1="640"
              x2="640"
              y2="0"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0" stopColor="#ff63c8" />
              <stop offset="0.16" stopColor="#ff8f9c" />
              <stop offset="0.36" stopColor="#ffc56e" />
              <stop offset="0.62" stopColor="#ffe7a6" stopOpacity="0.85" />
              <stop offset="1" stopColor="#fff6e2" stopOpacity="0" />
            </linearGradient>
            {/* Fades the band out perpendicular to its sharp left edge. */}
            <linearGradient
              id={`fade-${id}`}
              x1="416"
              y1="320"
              x2="815"
              y2="528"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0" stopColor="#fff" stopOpacity="1" />
              <stop offset="0.45" stopColor="#fff" stopOpacity="0.55" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <mask id={`mask-${id}`}>
              <rect x="0" y="0" width="1000" height="640" fill={`url(#fade-${id})`} />
            </mask>
            <linearGradient
              id={`core-${id}`}
              x1="230"
              y1="690"
              x2="760"
              y2="540"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0" stopColor="#ff9bd8" />
              <stop offset="0.35" stopColor="#f23bd0" />
              <stop offset="0.65" stopColor="#a03cf0" />
              <stop offset="1" stopColor="#8fa0ff" stopOpacity="0" />
            </linearGradient>
            <filter
              id={`soft-${id}`}
              filterUnits="userSpaceOnUse"
              x="-300"
              y="-300"
              width="1600"
              height="1240"
            >
              <feGaussianBlur stdDeviation="22" />
            </filter>
            <filter
              id={`softer-${id}`}
              filterUnits="userSpaceOnUse"
              x="-300"
              y="-300"
              width="1600"
              height="1240"
            >
              <feGaussianBlur stdDeviation="60" />
            </filter>
            <filter
              id={`edge-${id}`}
              filterUnits="userSpaceOnUse"
              x="-300"
              y="-300"
              width="1600"
              height="1240"
            >
              <feGaussianBlur stdDeviation="2.5" />
            </filter>
          </defs>

          {/* Lilac haze to the right of the fold. */}
          <ellipse
            cx="640"
            cy="470"
            rx="240"
            ry="95"
            fill="#b9a8ff"
            opacity="0.45"
            filter={`url(#softer-${id})`}
          />

          {/* The band: crisp left edge, fading to the right. */}
          <g mask={`url(#mask-${id})`}>
            <polygon
              points="229,680 604,-40 1040,-40 1040,680"
              fill={`url(#band-${id})`}
              filter={`url(#edge-${id})`}
            />
          </g>

          {/* The fold: a glowing magenta → violet curve at the base. */}
          <path
            d="M 225 700 C 285 615, 340 562, 450 540 S 600 532, 690 552"
            fill="none"
            stroke={`url(#core-${id})`}
            strokeWidth="64"
            strokeLinecap="round"
            filter={`url(#soft-${id})`}
            opacity="0.9"
          />
          <path
            d="M 262 660 C 315 590, 365 556, 462 540"
            fill="none"
            stroke="#ff4fd2"
            strokeWidth="10"
            strokeLinecap="round"
            filter={`url(#edge-${id})`}
            opacity="0.55"
          />
        </svg>
      </motion.div>
    </motion.div>
  );
}

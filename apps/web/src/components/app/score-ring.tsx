"use client";

import { motion } from "motion/react";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";

/** Small circular score (designs/ Sakrome "Match score"). `null` shows a dashed empty ring. */
export function ScoreRing({
  value,
  size = 52,
  stroke = 5,
  className,
}: {
  value: number | null;
  size?: number;
  stroke?: number;
  className?: string;
}) {
  const r = (size - stroke) / 2;
  const tone =
    value === null ? "#c9c9c4" : value >= 75 ? "#22a35a" : value >= 50 ? "#e3a21a" : "#e2483d";
  return (
    <span
      className={cx("relative inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#ecece8"
          strokeWidth={stroke}
          strokeDasharray={value === null ? "3 4" : undefined}
        />
        {value !== null ? (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={tone}
            strokeWidth={stroke}
            strokeLinecap="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: value / 100 }}
            transition={{ duration: 1.1, ease: EASE_OUT, delay: 0.15 }}
          />
        ) : null}
      </svg>
      <span
        className="relative font-medium tabular-nums"
        style={{ fontSize: Math.round(size * 0.27) }}
      >
        {value ?? "—"}
      </span>
    </span>
  );
}

"use client";

import { animate, useInView } from "motion/react";
import { useEffect, useRef } from "react";

/**
 * Counts from `from` to `to` when scrolled into view. Updates the DOM directly (no re-render per
 * frame). Screen readers get the final value immediately.
 */
export function CountUp({
  to,
  from = 0,
  duration = 1.8,
  delay = 0,
  suffix = "",
  prefix = "",
  className,
}: {
  to: number;
  from?: number;
  duration?: number;
  delay?: number;
  suffix?: string;
  prefix?: string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -10% 0px" });
  const format = (n: number) => `${prefix}${Math.round(n).toLocaleString("en-US")}${suffix}`;

  useEffect(() => {
    const el = ref.current;
    if (!el || !inView) return;
    const controls = animate(from, to, {
      duration,
      delay,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => {
        el.textContent = format(v);
      },
    });
    return () => controls.stop();
  }, [inView, from, to, duration, delay, prefix, suffix]); // format() uses only these

  return (
    <span className={className}>
      <span className="sr-only">{format(to)}</span>
      <span ref={ref} aria-hidden="true" className="tabular-nums">
        {format(from)}
      </span>
    </span>
  );
}

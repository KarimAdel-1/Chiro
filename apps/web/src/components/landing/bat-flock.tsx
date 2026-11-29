"use client";

import { PixelBat } from "@ii/ui";
import { motion } from "motion/react";

/**
 * Kiroween: a small flock of Chiro's pixel bats crosses the hero once when the page opens,
 * each at its own height, size and pace, flapping as it goes. Decorative only.
 */
const FLOCK = [
  { top: "14%", w: 64, delay: 0.2, duration: 6.5, rise: -40 },
  { top: "22%", w: 40, delay: 0.7, duration: 7.5, rise: -24 },
  { top: "9%", w: 30, delay: 1.1, duration: 8.5, rise: -18 },
  { top: "30%", w: 48, delay: 1.6, duration: 7, rise: -32 },
  { top: "18%", w: 26, delay: 2.2, duration: 9, rise: -14 },
] as const;

export function BatFlock() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {FLOCK.map((b, i) => (
        <motion.div
          key={i}
          className="absolute"
          style={{ top: b.top, width: b.w }}
          initial={{ left: "-12%", y: 0, opacity: 0 }}
          animate={{
            left: ["-12%", "40%", "112%"],
            y: [0, b.rise, b.rise / 2],
            opacity: [0, 1, 1, 0],
          }}
          transition={{
            delay: b.delay,
            duration: b.duration,
            ease: "easeInOut",
            times: [0, 0.5, 1],
            opacity: { delay: b.delay, duration: b.duration, times: [0, 0.08, 0.9, 1] },
          }}
        >
          <PixelBat animated className="w-full" />
        </motion.div>
      ))}
    </div>
  );
}

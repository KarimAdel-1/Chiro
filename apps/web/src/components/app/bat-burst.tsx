"use client";

import { PixelBat } from "@ii/ui";
import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { createPortal } from "react-dom";

/**
 * A small celebration: a handful of Chiro's bats fly out from the middle of the screen and away,
 * once, when something is done (a report approved). Decorative; it never blocks a click.
 */
const BATS = [
  { x: -46, y: -38, w: 54, d: 0 },
  { x: 44, y: -34, w: 44, d: 0.05 },
  { x: -30, y: 30, w: 36, d: 0.1 },
  { x: 38, y: 26, w: 40, d: 0.08 },
  { x: 0, y: -48, w: 30, d: 0.14 },
  { x: -54, y: 6, w: 28, d: 0.18 },
  { x: 56, y: -4, w: 32, d: 0.12 },
] as const;

export function BatBurst({ show, onDone }: { show: boolean; onDone: () => void }) {
  useEffect(() => {
    if (!show) return;
    const t = window.setTimeout(onDone, 1900);
    return () => window.clearTimeout(t);
  }, [show, onDone]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {show ? (
        <div aria-hidden className="pointer-events-none fixed inset-0 z-[60]">
          {BATS.map((b, i) => (
            <motion.div
              key={i}
              className="absolute top-1/2 left-1/2"
              style={{ width: b.w, marginLeft: -b.w / 2 }}
              initial={{ x: 0, y: 0, opacity: 0, scale: 0.4 }}
              animate={{
                x: `${b.x}vw`,
                y: `${b.y}vh`,
                opacity: [0, 1, 1, 0],
                scale: 1,
              }}
              transition={{
                duration: 1.6,
                delay: b.d,
                ease: "easeOut",
                opacity: { times: [0, 0.15, 0.7, 1], duration: 1.6, delay: b.d },
              }}
            >
              <PixelBat animated className="w-full" />
            </motion.div>
          ))}
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

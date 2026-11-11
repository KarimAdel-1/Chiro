"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";

/**
 * Motion policy (product decision, 10 Nov 2026): animations are ALWAYS on, regardless of the
 * operating system's "reduce motion" / "show animations" setting, and there is no on-site toggle.
 * Components must not use `useReducedMotion()` or Tailwind's `motion-safe:` / `motion-reduce:`
 * variants (those follow the OS setting).
 * Note: WCAG 2.2.2 asks for a pause control on motion that loops > 5 s; looping effects are kept
 * slow and subtle to limit the impact.
 */
export function MotionPreferenceProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="never">{children}</MotionConfig>;
}

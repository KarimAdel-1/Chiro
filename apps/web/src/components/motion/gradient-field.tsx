"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, useId, useRef } from "react";
import { cx } from "../ui";

/**
 * Diagonal gradient line behind a section: one soft band of light running from the section's
 * top-left corner to its bottom-right corner (yellow → orange → pink → violet → blue), behind the
 * content and touching the edges at both corners.
 *
 * Drawn as an SVG line stretched over the section; `vector-effect: non-scaling-stroke` keeps its
 * thickness in screen pixels whatever the section's size. GSAP ScrollTrigger grows it from the
 * top-left corner to the bottom-right corner as the section scrolls into view (smoothed by Lenis).
 */
export function DiagonalGlow({
  className,
  thickness = 130,
}: {
  className?: string;
  /** Band thickness in CSS pixels before blurring. */
  thickness?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId().replace(/:/g, "");

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    gsap.registerPlugin(ScrollTrigger);
    const ctx = gsap.context(() => {
      // Grow both strokes from the top-left corner to the bottom-right corner while scrolling in.
      gsap.fromTo(
        "[data-line], [data-core]",
        { attr: { x2: -4, y2: -4 } },
        {
          attr: { x2: 104, y2: 104 },
          ease: "none",
          stagger: 0.08,
          scrollTrigger: { trigger: el, start: "top 85%", end: "center 45%", scrub: 1 },
        },
      );
    }, el);
    return () => ctx.revert();
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={cx(
        // Feather only the top and bottom (no hard horizontal cut); left/right stay flush so the
        // line still meets the section edges at its corners.
        "pointer-events-none absolute inset-0 -z-10 overflow-hidden [mask-image:linear-gradient(180deg,transparent_0,#000_90px,#000_calc(100%-110px),transparent_100%)]",
        className,
      )}
    >
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 h-full w-full overflow-visible"
      >
        <defs>
          <linearGradient
            id={`diag-${id}`}
            x1="0"
            y1="0"
            x2="100"
            y2="100"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0" stopColor="#ffc94a" />
            <stop offset="0.24" stopColor="#ff9a4d" />
            <stop offset="0.48" stopColor="#ff5fb4" />
            <stop offset="0.72" stopColor="#a35cf5" />
            <stop offset="1" stopColor="#7d93ff" />
          </linearGradient>
        </defs>
        {/* Wide, very soft halo. */}
        <line
          data-line
          x1="-4"
          y1="-4"
          x2="104"
          y2="104"
          stroke={`url(#diag-${id})`}
          strokeWidth={thickness * 1.9}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          opacity="0.3"
          style={{ filter: "blur(44px)" }}
        />
        {/* Brighter core along the same diagonal. */}
        <line
          data-core
          x1="-4"
          y1="-4"
          x2="104"
          y2="104"
          stroke={`url(#diag-${id})`}
          strokeWidth={thickness}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          opacity="1"
          style={{ filter: "blur(16px)" }}
        />
      </svg>
    </div>
  );
}

"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { useEffect, type ReactNode } from "react";

/**
 * Smooth scrolling for every page: Lenis driven by GSAP's ticker, with ScrollTrigger kept in
 * sync on every Lenis scroll (the standard GSAP + Lenis setup). One frame loop for smooth scroll
 * and all GSAP animations. Motion's scroll hooks keep working because Lenis still moves the real
 * window scroll position.
 * Always on (motion policy: OS "reduce motion" settings are not consulted).
 */
export function SmoothScroll({ children }: { children: ReactNode }) {
  useEffect(() => {
    gsap.registerPlugin(ScrollTrigger);
    const lenis = new Lenis({
      duration: 1.2,
      anchors: { offset: -96 },
      autoRaf: false,
      // Lenis turns smoothing OFF when the OS asks for reduced motion (Windows "Animation effects"
      // off) unless told otherwise. Our motion policy (ADR-018) is always on.
      respectReducedMotion: false,
      // A scrollable card under the pointer (the live transcript and suggestions, coverage,
      // drawers) scrolls itself instead of the page.
      allowNestedScroll: true,
    });
    lenis.on("scroll", ScrollTrigger.update);
    const tick = (time: number) => lenis.raf(time * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    // Layout can shift after fonts load; recompute trigger positions once settled.
    const refresh = window.setTimeout(() => ScrollTrigger.refresh(), 600);
    return () => {
      window.clearTimeout(refresh);
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, []);
  return <>{children}</>;
}

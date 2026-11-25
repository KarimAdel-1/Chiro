"use client";

import { motion, useScroll, useTransform } from "motion/react";
import { useRef } from "react";
import { FadeIn, RevealWords } from "../motion/reveal";
import { Ribbon } from "../motion/ribbon";
import { Container } from "../ui";

/**
 * Hero, laid out exactly as designs/landing (0–3 s):
 *  - quiet off-white page; the light ribbon draws in from the bottom left, behind the header;
 *  - headline in the right half, sharpening word by word from blurred grey to ink;
 *  - bottom row: "©" line (left), a short note (centre-right), "Scroll to explore" (right).
 * Scrolling away lifts the headline and lets the ribbon drift up and fade.
 */
export function Hero() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  const textY = useTransform(scrollYProgress, [0, 1], [0, -110]);
  const textOpacity = useTransform(scrollYProgress, [0, 0.75], [1, 0]);

  return (
    <section
      ref={ref}
      aria-labelledby="hero-title"
      className="relative -mt-[76px] flex min-h-[600px] flex-col overflow-hidden pt-[76px] sm:min-h-svh"
    >
      <Ribbon scrollTarget={ref} className="-left-[30%] w-[150%] sm:-left-[6%] sm:w-[112%]" />

      <Container className="relative flex flex-1 items-center py-14">
        <motion.div
          style={{ y: textY, opacity: textOpacity }}
          className="w-full sm:ml-[42%] sm:w-[58%] lg:ml-[46%] lg:w-[50%]"
        >
          <h1 id="hero-title" className="sr-only">
            Kiviro: the interview copilot for teams that hire with evidence
          </h1>
          <RevealWords
            as="p"
            text="The interview copilot for teams that hire with evidence"
            className="text-display max-w-[15ch] text-ink"
            delay={0.9}
            stagger={0.085}
          />
        </motion.div>
      </Container>

      <Container className="relative grid grid-cols-2 items-end gap-x-6 gap-y-4 pb-7 sm:grid-cols-[1fr_1.1fr_1fr]">
        <FadeIn trigger="mount" delay={2.1} y={6}>
          <p className="text-[11px] font-medium tracking-[0.02em] text-ink/80 uppercase">
            © 2026 Kiviro
          </p>
        </FadeIn>
        <FadeIn
          trigger="mount"
          delay={2.3}
          y={6}
          className="col-span-2 row-start-1 sm:col-span-1 sm:row-auto"
        >
          <p className="max-w-[300px] text-[12px] leading-relaxed text-muted">
            Built to make interviews fair, structured and evidence-based, so teams hire the right
            people with confidence.
          </p>
        </FadeIn>
        <FadeIn trigger="mount" delay={2.5} y={6} className="justify-self-end">
          <a href="#platform" className="text-[12px] text-subtle transition-colors hover:text-ink">
            Scroll to explore
          </a>
        </FadeIn>
      </Container>
    </section>
  );
}

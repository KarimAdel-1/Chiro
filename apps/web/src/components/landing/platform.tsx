"use client";

import { motion, useScroll, useTransform } from "motion/react";
import { useRef } from "react";
import { DiagonalGlow } from "../motion/gradient-field";
import { EASE_OUT, FadeIn, RevealLines } from "../motion/reveal";
import { ButtonLink, Container } from "../ui";
import { DashboardPreview } from "./dashboard-preview";

/**
 * Section 2, as designs/landing (3–8 s): a two-line title rising out of its mask, a one-line
 * description, small "Get started" / "View demo" pills, then the product panel rising while its
 * numbers count up and the chart grows. Behind the buttons and the dashboard, a diagonal gradient
 * line runs from the top-left (level with the buttons) to the bottom-right of the section.
 */
export function Platform() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "start start"] });
  const panelY = useTransform(scrollYProgress, [0, 1], [120, 0]);
  const glow = useTransform(scrollYProgress, [0, 1], [0.2, 1]);

  return (
    <section id="platform" ref={ref} className="relative scroll-mt-6 pt-16 sm:pt-20">
      <Container>
        <RevealLines
          lines={["Everything you need to run your", "interview process in one system"]}
          className="text-title text-ink"
        />
        <FadeIn delay={0.25} y={10}>
          <p className="mt-3 text-[13px] text-muted">
            Prepare interviews, track candidates, and make confident, evidence-backed decisions, all
            in one place.
          </p>
        </FadeIn>
      </Container>

      {/* Full-width block from the buttons down: the gradient line spans exactly this block, so it
          starts at the "Get started" / "View demo" row and touches both section edges. */}
      <div className="relative mt-5 pb-20 sm:pb-24">
        <DiagonalGlow />
        <Container>
          <FadeIn delay={0.35} y={10} className="flex flex-wrap gap-2">
            <ButtonLink href="/sign-up" size="sm">
              Get started
            </ButtonLink>
            <ButtonLink href="#how-it-works" variant="secondary" size="sm">
              View demo
            </ButtonLink>
          </FadeIn>

          <div className="relative mt-10">
            {/* Soft glow right behind the panel: yellow left, violet right, pink below. */}
            <motion.div
              aria-hidden="true"
              style={{ opacity: glow }}
              className="pointer-events-none absolute -inset-x-10 -inset-y-12 rounded-[48px] bg-[radial-gradient(60%_70%_at_20%_60%,rgb(255_214_110/0.7),transparent_70%),radial-gradient(50%_60%_at_85%_40%,rgb(154_134_255/0.45),transparent_70%),radial-gradient(40%_50%_at_55%_100%,rgb(255_143_214/0.4),transparent_70%)] blur-2xl"
            />
            <motion.div
              style={{ y: panelY }}
              initial={{ opacity: 0 }}
              whileInView={{ opacity: 1 }}
              viewport={{ once: true, margin: "0px 0px -10% 0px" }}
              transition={{ duration: 1, ease: EASE_OUT }}
              className="relative"
            >
              <DashboardPreview />
            </motion.div>
          </div>
        </Container>
      </div>
    </section>
  );
}

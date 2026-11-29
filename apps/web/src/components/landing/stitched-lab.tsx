"use client";

import { PixelBat } from "@ii/ui";
import { motion } from "motion/react";
import { FadeIn, RevealLines } from "../motion/reveal";
import { Container } from "../ui";

/**
 * Kiroween, Frankenstein: the parts Chiro is stitched together from, sewn to the bat at the
 * centre with dashed "stitch" seams that draw in as the section scrolls into view.
 */
const PARTS = [
  {
    title: "Live speech",
    body: "Transcribes the room or the call as people talk, Arabic and English mixed in one sentence.",
  },
  {
    title: "A second listen",
    body: "After the interview, the whole recording is transcribed again, word for word, with speakers.",
  },
  {
    title: "A crew of AI agents",
    body: "Plan the interview, suggest the next question, judge answers with the interviewer's help in view.",
  },
  {
    title: "Desktop and web",
    body: "A desktop copilot beside any meeting app, and a web app for the whole hiring team.",
  },
  {
    title: "Evidence, not vibes",
    body: "Every rating cites the candidate's own words; people approve, change or override anything.",
  },
  {
    title: "Built with Kiro",
    body: "Specs, steering, hooks and MCP in the repository's .kiro folder, from first commit to last.",
  },
] as const;

/** Positions around the centre (percent of the stage), left column then right column. */
const SPOTS = [
  { x: 4, y: 6 },
  { x: 4, y: 40 },
  { x: 4, y: 74 },
  { x: 66, y: 6 },
  { x: 66, y: 40 },
  { x: 66, y: 74 },
] as const;

export function StitchedLab() {
  return (
    <section aria-label="Stitched together, brought to life" className="relative py-20 sm:py-24">
      <Container>
        <RevealLines
          lines={["Stitched together,", "brought to life"]}
          className="text-title text-ink"
        />
        <FadeIn delay={0.2} y={10}>
          <p className="mt-3 max-w-xl text-[13px] text-muted">
            Chiro is a Frankenstein of technologies that don&apos;t usually work together: live
            speech, a crew of AI agents, a desktop app and a web app, sewn into one copilot for
            interviews.
          </p>
        </FadeIn>

        {/* Phones: a simple list. Wider screens: the parts around the bat, joined by seams. */}
        <ul className="mt-10 grid gap-3 sm:hidden">
          {PARTS.map((p) => (
            <li
              key={p.title}
              className="rounded-[20px] border border-dashed border-line-strong bg-white/70 p-4"
            >
              <p className="text-[14px] font-medium">{p.title}</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{p.body}</p>
            </li>
          ))}
        </ul>

        <div className="relative mt-12 hidden h-[520px] sm:block">
          <svg
            aria-hidden
            className="absolute inset-0 h-full w-full"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            {SPOTS.map((s, i) => {
              const fromX = s.x < 50 ? s.x + 30 : s.x;
              const fromY = s.y + 9;
              return (
                <motion.path
                  key={i}
                  d={`M ${fromX} ${fromY} C 50 ${fromY}, 50 50, 50 50`}
                  fill="none"
                  stroke="url(#seam)"
                  strokeWidth={2}
                  strokeDasharray="7 5"
                  vectorEffect="non-scaling-stroke"
                  initial={{ pathLength: 0, opacity: 0 }}
                  whileInView={{ pathLength: 1, opacity: 1 }}
                  viewport={{ once: true, amount: 0.4 }}
                  transition={{ duration: 1.1, delay: 0.15 * i, ease: "easeInOut" }}
                />
              );
            })}
            <defs>
              <linearGradient id="seam" x1="0" x2="1">
                <stop offset="0" stopColor="#ff8a1f" />
                <stop offset="1" stopColor="#5b2bd6" />
              </linearGradient>
            </defs>
          </svg>

          <motion.div
            className="absolute top-1/2 left-1/2 flex h-36 w-36 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-dashed border-line-strong bg-white/80"
            initial={{ scale: 0.8, opacity: 0 }}
            whileInView={{ scale: 1, opacity: 1 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ duration: 0.6, delay: 0.9 }}
          >
            <PixelBat animated className="w-24" title="Chiro" />
          </motion.div>

          {PARTS.map((p, i) => (
            <motion.div
              key={p.title}
              className="absolute w-[30%] rounded-[20px] border border-dashed border-line-strong bg-white/80 p-4 backdrop-blur"
              style={{ left: `${SPOTS[i]!.x}%`, top: `${SPOTS[i]!.y}%` }}
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.3 }}
              transition={{ duration: 0.5, delay: 0.1 * i }}
            >
              <p className="text-[14px] font-medium">{p.title}</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{p.body}</p>
            </motion.div>
          ))}
        </div>
      </Container>
    </section>
  );
}

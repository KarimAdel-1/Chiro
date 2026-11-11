"use client";

import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { EASE_OUT, FadeItem, Stagger } from "../motion/reveal";
import { ButtonLink, Container, cx } from "../ui";
import { Avatar, enter, MockPanel, Pill, ScoreRing } from "../marketing/animated/app-mock";
import { Bar } from "../marketing/animated/kit";
import { SectionHeading } from "../marketing/section-heading";

/**
 * "Build your team with clarity" (designs/landing, 9–12 s): three cards enter one after another;
 * each has a live widget from the product UI on a soft aurora backdrop.
 */
export function TeamCards() {
  return (
    <section className="relative py-24 sm:py-32">
      <Container>
        <SectionHeading
          title={["Build your team", "with clarity"]}
          description="From the first CV to the signed offer, every step is structured, explainable and shared with the people who decide."
          action={
            <ButtonLink href="/sign-up" size="sm">
              Start building your team
            </ButtonLink>
          }
        />
        <Stagger className="mt-12 grid gap-5 md:grid-cols-3" stagger={0.18}>
          <TeamCard
            backdrop="warm"
            title="Add the right candidates faster"
            body="Upload a CV and the key facts are pulled out for you to check, matched against the role's must-haves."
          >
            <AddCandidateWidget />
          </TeamCard>
          <TeamCard
            backdrop="green"
            title="Filter out noise, focus on evidence"
            body="See who's moving forward and why, with every rating backed by what the candidate actually said."
          >
            <ChipCarousel />
          </TeamCard>
          <TeamCard
            backdrop="lilac"
            title="Turn interviews into hires"
            body="Approve reports, compare candidates on the same rubric, and record the decision with its reasons."
          >
            <DecisionWidget />
          </TeamCard>
        </Stagger>
      </Container>
    </section>
  );
}

// Soft aurora fields (the landing palette: yellow → pink → violet), one per card.
const BACKDROPS = {
  warm: "bg-[radial-gradient(circle_at_18%_20%,#fff1c4_0,transparent_42%),radial-gradient(circle_at_85%_85%,#ffc9e6_0,transparent_50%),linear-gradient(140deg,#ffe3a3,#ffc8a8_50%,#ffb8d8)]",
  green:
    "bg-[radial-gradient(circle_at_20%_25%,#ffe0f2_0,transparent_40%),radial-gradient(circle_at_80%_80%,#e3b3f7_0,transparent_50%),linear-gradient(150deg,#ffc7e6,#f3a9de_50%,#d6a3f3)]",
  lilac:
    "bg-[radial-gradient(circle_at_80%_15%,#efe9ff_0,transparent_40%),radial-gradient(circle_at_15%_80%,#b7c6ff_0,transparent_50%),linear-gradient(160deg,#e6defe,#c8b8ff_50%,#aabdff)]",
} as const;

function Bokeh({ tone }: { tone: keyof typeof BACKDROPS }) {
  const dots =
    tone === "lilac"
      ? []
      : [
          ["12%", "18%", 70],
          ["72%", "12%", 54],
          ["84%", "62%", 90],
          ["30%", "78%", 60],
        ];
  return (
    <>
      {dots.map(([l, t, s], i) => (
        <span
          key={i}
          aria-hidden="true"
          className="animate-aurora-drift absolute rounded-full bg-white/25 blur-xl"
          style={{ left: l, top: t, width: s, height: s, animationDelay: `${i * -3}s` }}
        />
      ))}
    </>
  );
}

function TeamCard({
  backdrop,
  title,
  body,
  children,
}: {
  backdrop: keyof typeof BACKDROPS;
  title: string;
  body: string;
  children: ReactNode;
}) {
  return (
    <FadeItem as="article" className="group">
      <div
        className={cx(
          "relative flex min-h-[300px] items-center justify-center overflow-hidden rounded-[22px] p-6  transition-transform duration-500 group-hover:-translate-y-1 lg:aspect-[1.08] lg:min-h-0",
          BACKDROPS[backdrop],
        )}
      >
        <Bokeh tone={backdrop} />
        <div className="relative w-full max-w-[280px]">{children}</div>
      </div>
      <h3 className="mt-4 text-[15px] font-medium tracking-[-0.02em]">{title}</h3>
      <p className="mt-1 max-w-[34ch] text-[13px] leading-relaxed text-muted">{body}</p>
    </FadeItem>
  );
}

/* ---------------------------------------------------------------------------------------- */

const FACTS = [
  { text: "7 years of React and TypeScript", ok: true },
  { text: "Led an accessibility programme", ok: true },
  { text: "GraphQL not mentioned", ok: false },
];

/** Candidates: a CV uploads, facts are extracted with their source, the match settles. */
export function AddCandidateWidget() {
  const [phase, setPhase] = useState(0); // 0 uploading · 1 extracting · 2 matched
  useEffect(() => {
    const t = window.setInterval(() => setPhase((p) => (p + 1) % 4), 1700);
    return () => window.clearInterval(t);
  }, []);
  const shown = phase === 0 ? 0 : phase === 1 ? 2 : 3;
  return (
    <MockPanel
      title="Add candidate"
      subtitle="Senior Frontend Engineer"
      right={
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink text-white">
          <Icon name="plus" className="h-4 w-4" />
        </span>
      }
    >
      <div className="flex items-center gap-2.5 rounded-[14px] bg-white/90 p-2.5">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent-soft text-accent">
          <Icon name="doc" className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[11.5px] font-medium">maya_okafor_cv.pdf</span>
          <span className="mt-1 block h-1 overflow-hidden rounded-full bg-ink/[0.07]">
            <motion.span
              className="block h-full rounded-full bg-ink"
              animate={{ width: phase === 0 ? "45%" : "100%" }}
              transition={{ duration: 0.9, ease: EASE_OUT }}
            />
          </span>
        </span>
      </div>
      <ul className="mt-2 grid gap-1.5">
        {FACTS.map((f, i) => (
          <motion.li
            key={f.text}
            animate={{ opacity: i < shown ? 1 : 0.25, x: i < shown ? 0 : 6 }}
            transition={{ duration: 0.4, ease: EASE_OUT }}
            className="flex items-center gap-2 text-[11px]"
          >
            {f.ok ? (
              <Icon name="check" className="h-3.5 w-3.5 shrink-0 text-success" />
            ) : (
              <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-dashed border-line-strong" />
            )}
            <span className={cx("truncate", !f.ok && "text-subtle")}>{f.text}</span>
          </motion.li>
        ))}
      </ul>
      <div className="mt-3 flex items-center justify-between">
        <span className="text-[20px] leading-none font-light tracking-[-0.03em] tabular-nums">
          {phase >= 2 ? "83%" : "—"}
        </span>
        {phase >= 2 ? (
          <Pill tone="green" dot={false}>
            Strong match
          </Pill>
        ) : (
          <Pill tone="violet" dot={false}>
            Reading the CV
          </Pill>
        )}
      </div>
    </MockPanel>
  );
}

const CHIPS: { icon: IconName; label: string; sub: string; value: number; dot: string }[] = [
  {
    icon: "candidates",
    label: "Total candidates",
    sub: "All candidates in pipeline",
    value: 98,
    dot: "bg-aurora-yellow",
  },
  {
    icon: "check",
    label: "Shortlisted",
    sub: "Moving forward",
    value: 36,
    dot: "bg-aurora-pink",
  },
  {
    icon: "spark",
    label: "Strong evidence",
    sub: "Every must-have quoted",
    value: 8,
    dot: "bg-aurora-magenta",
  },
  {
    icon: "calendar",
    label: "Interviews this week",
    sub: "Across 5 roles",
    value: 14,
    dot: "bg-aurora-violet",
  },
];

/** A vertical wheel of stat rows; the focused one is a crisp app panel, the others recede. */
export function ChipCarousel() {
  const [active, setActive] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setActive((a) => (a + 1) % CHIPS.length), 2200);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="relative h-56" aria-hidden="true">
      {CHIPS.map((chip, i) => {
        let offset = i - active;
        if (offset > CHIPS.length / 2) offset -= CHIPS.length;
        if (offset < -CHIPS.length / 2) offset += CHIPS.length;
        const focused = offset === 0;
        return (
          <motion.div
            key={chip.label}
            className={cx(
              "absolute inset-x-0 top-1/2 flex items-center gap-3 rounded-[18px] border px-3.5 py-2.5",
              focused
                ? "border-white/90 bg-white/90 text-ink"
                : "border-white/40 bg-white/35 text-ink/60",
            )}
            initial={false}
            animate={{
              y: `calc(-50% + ${offset * 64}px)`,
              scale: focused ? 1 : 0.9,
              opacity: Math.abs(offset) > 1 ? 0 : focused ? 1 : 0.8,
              filter: focused ? "blur(0px)" : "blur(1px)",
            }}
            transition={{ duration: 0.8, ease: EASE_OUT }}
          >
            <span
              className={cx(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink",
                chip.dot,
              )}
            >
              <Icon name={chip.icon} className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate text-[12.5px] font-medium">{chip.label}</span>
              <span className="block truncate text-[10.5px] text-subtle">{chip.sub}</span>
            </span>
            <span className="text-[26px] leading-none font-light tracking-[-0.04em] tabular-nums">
              {chip.value}
            </span>
          </motion.div>
        );
      })}
    </div>
  );
}

/** Decide: the approved report with its confirmed score, then the recorded decision. */
export function DecisionWidget() {
  const comps = [
    { c: "React & TypeScript", v: 100 },
    { c: "System design", v: 75 },
    { c: "Communication", v: 100 },
  ];
  return (
    <MockPanel>
      <div className="flex items-center gap-3">
        <Avatar name="Maya Okafor" size={40} tone={2} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium">Maya Okafor</p>
          <p className="truncate text-[10.5px] text-subtle">Senior Frontend Engineer</p>
        </div>
        <ScoreRing value={85} size={44} stroke={5} />
      </div>
      <ul className="mt-3.5 space-y-2">
        {comps.map((c, i) => (
          <li key={c.c}>
            <p className="mb-1 flex justify-between text-[10.5px]">
              <span>{c.c}</span>
              <span className="text-subtle">{c.v}</span>
            </p>
            <Bar value={c.v} tone="aurora" delay={0.4 + i * 0.12} />
          </li>
        ))}
      </ul>
      <motion.div
        {...enter(0, 1.1)}
        className="mt-3.5 flex items-center gap-1.5 rounded-[14px] bg-white/90 p-2"
      >
        <Pill tone="green" dot={false}>
          Approved
        </Pill>
        <Pill tone="pink">Offer</Pill>
        <span className="ml-auto flex h-6 w-6 items-center justify-center rounded-full bg-ink text-white">
          <Icon name="check" className="h-3 w-3" />
        </span>
      </motion.div>
    </MockPanel>
  );
}

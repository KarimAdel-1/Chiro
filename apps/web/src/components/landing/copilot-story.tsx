"use client";

import { AnimatePresence, motion, useMotionValueEvent, useScroll } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { Aurora } from "../motion/aurora";
import { EASE_OUT, FadeIn } from "../motion/reveal";
import { Container, cx } from "../ui";
import {
  Avatar,
  enter,
  LevelPicker,
  MockButton,
  MockCard,
  MockPanel,
  type MockLevel,
  Pill,
  ScorePill,
  ScoreRing,
  type Tone,
} from "../marketing/animated/app-mock";
import { SectionHeading } from "../marketing/section-heading";

/**
 * Sticky scroll story: four steps of an interview. On large screens the visual stays pinned and
 * changes as you scroll; on small screens each step is stacked with its own visual.
 */

type Step = { id: string; icon: IconName; title: string; body: string; visual: () => ReactNode };

const STEPS: Step[] = [
  {
    id: "prepare",
    icon: "doc",
    title: "Prepare in minutes",
    body: "A briefing maps the CV against the role's must-haves, flags claims worth probing, and plans questions for every competency.",
    visual: () => <PrepareVisual />,
  },
  {
    id: "interview",
    icon: "mic",
    title: "Listen, then suggest",
    body: "After consent, the desktop app transcribes the conversation and suggests the next best follow-up, grounded in what was just said.",
    visual: () => <InterviewVisual />,
  },
  {
    id: "assess",
    icon: "scale",
    title: "Rate with evidence",
    body: "Each competency gets a proposed level with quotes as evidence. Missing evidence is labelled, never guessed. You confirm every rating.",
    visual: () => <AssessVisual />,
  },
  {
    id: "decide",
    icon: "team",
    title: "Decide together",
    body: "Compare candidates on the same rubric, share an approved report, and record the decision with its reasons.",
    visual: () => <DecideVisual />,
  },
];

export function CopilotStory() {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });
  useMotionValueEvent(scrollYProgress, "change", (v) => {
    setActive(Math.min(STEPS.length - 1, Math.max(0, Math.floor(v * STEPS.length))));
  });

  return (
    <section id="how-it-works" className="scroll-mt-20 py-24 sm:py-32">
      <Container>
        <SectionHeading
          title={["A copilot in the room,", "not in the way"]}
          description="It prepares you, listens with consent, and drafts the evidence. People make every call."
        />
      </Container>

      {/* Large screens: pinned visual, scroll-driven steps. */}
      <div
        ref={ref}
        className="relative mt-10 hidden lg:block"
        style={{ height: `${STEPS.length * 75}vh` }}
      >
        <div className="sticky top-20 flex h-[calc(100vh-6rem)] items-center">
          <Container className="grid grid-cols-[0.9fr_1.1fr] items-center gap-16">
            <ol className="relative space-y-2">
              {STEPS.map((s, i) => (
                <li key={s.id} className="relative">
                  {i < STEPS.length - 1 ? (
                    // Connector from this icon's bottom to the next icon's top, centred exactly on
                    // the icons: 12px padding + half of the 40px icon = 32px from the left.
                    <span
                      aria-hidden="true"
                      className="absolute top-[52px] -bottom-5 left-[31.5px] z-10 w-px overflow-hidden bg-line"
                    >
                      <motion.span
                        className="bg-aurora absolute inset-0 origin-top"
                        initial={false}
                        animate={{ scaleY: i < active ? 1 : 0 }}
                        transition={{ duration: 0.6, ease: EASE_OUT }}
                      />
                    </span>
                  ) : null}
                  <div
                    className={cx(
                      "flex gap-4 rounded-2xl p-3 transition-colors duration-500",
                      i === active ? "bg-surface-raised/80" : "",
                    )}
                  >
                    <span
                      className={cx(
                        "relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors duration-500",
                        i === active
                          ? "border-transparent bg-ink text-white"
                          : "border-line bg-surface-raised text-subtle",
                      )}
                    >
                      <Icon name={s.icon} />
                    </span>
                    <div>
                      <p
                        className={cx(
                          "text-[17px] font-medium tracking-[-0.02em] transition-colors",
                          i === active ? "text-ink" : "text-subtle",
                        )}
                      >
                        {s.title}
                      </p>
                      <motion.p
                        initial={false}
                        animate={{
                          height: i === active ? "auto" : 0,
                          opacity: i === active ? 1 : 0,
                        }}
                        transition={{ duration: 0.5, ease: EASE_OUT }}
                        className="overflow-hidden text-sm leading-relaxed text-muted"
                      >
                        <span className="block pt-1.5">{s.body}</span>
                      </motion.p>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
            <VisualStage>
              <AnimatePresence mode="wait">
                <motion.div
                  key={STEPS[active]!.id}
                  initial={{ opacity: 0, y: 24, filter: "blur(8px)" }}
                  animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                  exit={{ opacity: 0, y: -16, filter: "blur(6px)" }}
                  transition={{ duration: 0.55, ease: EASE_OUT }}
                >
                  {STEPS[active]!.visual()}
                </motion.div>
              </AnimatePresence>
            </VisualStage>
          </Container>
        </div>
      </div>

      {/* Small screens: stacked. */}
      <Container className="mt-12 space-y-14 lg:hidden">
        {STEPS.map((s) => (
          <FadeIn key={s.id}>
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-ink text-white">
                <Icon name={s.icon} />
              </span>
              <p className="text-lg font-medium tracking-[-0.02em]">{s.title}</p>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-muted">{s.body}</p>
            <div className="mt-5">
              <VisualStage>{s.visual()}</VisualStage>
            </div>
          </FadeIn>
        ))}
      </Container>
    </section>
  );
}

export function VisualStage({ children }: { children: ReactNode }) {
  return (
    <div className="relative overflow-hidden rounded-[28px] p-5 ring-1 ring-white/70 sm:p-8">
      <Aurora variant="contained" className="opacity-80" />
      <div className="relative min-h-[360px]">{children}</div>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------- */
/* Visuals (illustrative, fictional data). Each is a small piece of the real product UI.     */

export function PrepareVisual() {
  const plan = [
    { c: "System design", q: 3, m: 15 },
    { c: "Ownership", q: 2, m: 10 },
    { c: "Testing strategy", q: 2, m: 10 },
  ];
  return (
    <div className="grid gap-3">
      <MockPanel
        title="Technical interview with Daniel Reyes"
        subtitle="Senior Backend Engineer · Today 14:00 · 60 min"
        right={<Avatar name="Daniel Reyes" size={38} tone={1} />}
      >
        <div className="grid gap-2 sm:grid-cols-2">
          <motion.div {...enter(0)}>
            <MockCard className="h-full">
              <p className="text-[10.5px] text-subtle">Claims to verify</p>
              <p className="mt-1.5 text-[12px] leading-snug">
                “Owned the billing migration end to end.”
              </p>
              <p className="mt-1.5 text-[10px] text-subtle">CV · page 2</p>
            </MockCard>
          </motion.div>
          <motion.div {...enter(1)}>
            <MockCard className="h-full">
              <p className="text-[10.5px] text-subtle">Gaps to explore</p>
              <div className="mt-2 flex flex-wrap gap-1">
                <Pill tone="amber" dot={false}>
                  Testing strategy
                </Pill>
                <Pill tone="amber" dot={false}>
                  Kafka
                </Pill>
              </div>
            </MockCard>
          </motion.div>
        </div>
      </MockPanel>
      <MockPanel title="Interview plan" subtitle="Every competency gets questions" icon="doc">
        <ul className="grid gap-1.5">
          {plan.map((p, i) => (
            <motion.li
              key={p.c}
              {...enter(i, 0.35)}
              className="flex items-center gap-3 rounded-[14px] bg-white/90 px-3 py-2 text-[12px]"
            >
              <Icon name="check" className="h-3.5 w-3.5 text-success" />
              <span className="flex-1 font-medium">{p.c}</span>
              <span className="text-subtle">{p.q} questions</span>
              <Pill tone="grey" dot={false}>
                {p.m} min
              </Pill>
            </motion.li>
          ))}
        </ul>
      </MockPanel>
    </div>
  );
}

export function InterviewVisual() {
  const lines = [
    { who: "You", text: "How did you handle the migration to event-driven billing?" },
    {
      who: "Candidate",
      text: "We moved invoices to a queue and made every consumer idempotent, so retries were safe.",
    },
    { who: "You", text: "What broke first under load?" },
  ];
  return (
    <div className="grid gap-3">
      <MockPanel
        title="Live transcript"
        subtitle="Daniel Reyes · Technical interview"
        right={<Pill tone="red">Recording · 18:42</Pill>}
      >
        <ul className="space-y-2">
          {lines.map((l, i) => (
            <motion.li
              key={i}
              {...enter(i, 0.2, 0.45)}
              className="flex gap-2.5 rounded-[14px] bg-white/90 p-2.5 text-[12px] leading-relaxed"
            >
              <Pill
                tone={l.who === "You" ? "grey" : "green"}
                dot={false}
                className="shrink-0 self-start"
              >
                {l.who}
              </Pill>
              <span className="pt-0.5">{l.text}</span>
            </motion.li>
          ))}
        </ul>
      </MockPanel>
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ delay: 1.5, duration: 0.6, ease: EASE_OUT }}
        className="rounded-[22px] border border-white/90 bg-white p-4"
      >
        <div>
          <div className="flex items-center gap-2">
            <span className="bg-aurora flex h-7 w-7 items-center justify-center rounded-full text-white">
              <Icon name="spark" className="h-3.5 w-3.5" />
            </span>
            <p className="text-[12px] font-medium">Suggested next</p>
            <Pill tone="violet" dot={false} className="ml-auto">
              System design
            </Pill>
          </div>
          <p className="mt-2.5 text-[14px] leading-snug">
            “You mentioned idempotent consumers. How did you detect duplicates, and what was the
            trade-off?”
          </p>
          <p className="mt-2 text-[11px] text-subtle">From the CV: “billing migration”</p>
        </div>
      </motion.div>
    </div>
  );
}

const ASSESS = [
  {
    c: "System design",
    w: 3,
    proposed: "Exceeds" as MockLevel,
    pts: 100,
    quote: "“…made every consumer idempotent, so retries were safe.”",
    t: "18:12",
  },
  {
    c: "Ownership",
    w: 2,
    proposed: "Meets" as MockLevel,
    pts: 75,
    quote: "“I owned the replay tooling end to end.”",
    t: "19:40",
  },
  {
    c: "Testing strategy",
    w: 1,
    proposed: "Not assessed" as MockLevel,
    pts: 0,
    quote: null,
    t: null,
  },
];

/** Same rules as the app: only confirmed ratings count; under 60% coverage = no number. */
function mockScore(confirmed: number) {
  const done = ASSESS.slice(0, confirmed).filter((r) => r.proposed !== "Not assessed");
  const total = ASSESS.reduce((a, r) => a + r.w, 0);
  const w = done.reduce((a, r) => a + r.w, 0);
  if (!w || w / total < 0.6) return null;
  return Math.round(done.reduce((a, r) => a + r.w * r.pts, 0) / w);
}

export function AssessVisual() {
  // The interviewer confirms one proposal at a time; the confirmed score follows.
  const [confirmed, setConfirmed] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setConfirmed((n) => (n >= ASSESS.length ? 0 : n + 1)), 1500);
    return () => window.clearInterval(t);
  }, []);
  const score = mockScore(confirmed);
  return (
    <MockPanel
      title="Competency ratings"
      subtitle={`${confirmed} of ${ASSESS.length} confirmed · only confirmed ratings count`}
      right={<ScoreRing key={score ?? "none"} value={score} size={46} stroke={5} />}
    >
      <ul className="grid gap-2">
        {ASSESS.map((r, i) => (
          <motion.li key={r.c} {...enter(i)} className="rounded-[16px] bg-white/90 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12.5px] font-medium">
                {r.c} <span className="font-normal text-subtle">· weight {r.w}</span>
              </p>
              <p className="text-[10.5px] text-subtle">
                Proposed: <span className="font-medium text-accent-strong">{r.proposed}</span>
              </p>
            </div>
            {r.quote ? (
              <p className="mt-1.5 flex items-start gap-1.5 text-[11.5px] text-muted">
                <Icon name="quote" className="mt-0.5 h-3 w-3 shrink-0" />
                <span>
                  {r.quote} <span className="text-subtle">{r.t}</span>
                </span>
              </p>
            ) : (
              <p className="mt-1.5 text-[11.5px] text-muted">
                Not discussed. Ask about it in the next round.
              </p>
            )}
            <div className="mt-2.5">
              <LevelPicker
                id={`assess-${i}`}
                proposed={r.proposed}
                value={i < confirmed ? r.proposed : null}
              />
            </div>
          </motion.li>
        ))}
      </ul>
    </MockPanel>
  );
}

const LEVEL_TONE: Record<MockLevel, Tone> = {
  Exceeds: "green",
  Meets: "blue",
  "Partially meets": "amber",
  Below: "red",
  "Not assessed": "grey",
};

export function DecideVisual() {
  const cols = ["System design", "Ownership", "Testing"];
  const people: { n: string; score: number | null; v: MockLevel[] }[] = [
    { n: "Priya Nair", score: 90, v: ["Exceeds", "Meets", "Not assessed"] },
    { n: "Arjun Mehta", score: 84, v: ["Meets", "Exceeds", "Meets"] },
    { n: "Tom Larsen", score: 63, v: ["Partially meets", "Meets", "Partially meets"] },
  ];
  return (
    <MockPanel
      title="Compare candidates"
      subtitle="Senior Backend Engineer · same rubric for everyone"
      right={<MockButton>Record decision</MockButton>}
    >
      <div className="rounded-[16px] bg-white/90 p-2">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 px-2 pb-1.5 text-[10px] text-subtle sm:grid-cols-[1.5fr_0.7fr_repeat(3,1fr)]">
          <span>Candidate</span>
          <span>Score</span>
          {cols.map((c) => (
            <span key={c} className="hidden truncate sm:block">
              {c}
            </span>
          ))}
        </div>
        {people.map((p, i) => (
          <motion.div
            key={p.n}
            {...enter(i)}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-[12px] px-2 py-2 text-[11.5px] sm:grid-cols-[1.5fr_0.7fr_repeat(3,1fr)]"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Avatar name={p.n} size={26} />
              <span className="truncate font-medium">{p.n}</span>
            </span>
            <ScorePill value={p.score} />
            {p.v.map((l, j) => (
              <Pill
                key={j}
                tone={LEVEL_TONE[l]}
                dot={l !== "Not assessed"}
                className="hidden text-[10px] sm:inline-flex"
              >
                {l === "Partially meets" ? "Partially" : l === "Not assessed" ? "n/a" : l}
              </Pill>
            ))}
          </motion.div>
        ))}
      </div>
      <motion.div
        {...enter(0, 0.9)}
        className="mt-3 flex items-center gap-2 rounded-[14px] bg-white/90 px-3 py-2.5 text-[11.5px]"
      >
        <Pill tone="pink">Offer</Pill>
        <span className="min-w-0 flex-1 truncate">
          Arjun Mehta · decided by Hana Sato, reasons recorded
        </span>
        <Icon name="check" className="h-3.5 w-3.5 text-success" />
      </motion.div>
    </MockPanel>
  );
}

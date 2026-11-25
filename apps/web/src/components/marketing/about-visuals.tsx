"use client";

import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "../icons";
import { LogoMark } from "../logo";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { Avatar, enter, LevelPicker, MockPanel, type MockLevel, Pill } from "./animated/app-mock";

/** About page visuals: real pieces of the product UI that show what we believe. */

const TINT = {
  warm: "bg-[radial-gradient(70%_80%_at_0%_100%,rgb(255_196_110/0.75),transparent_65%),radial-gradient(60%_70%_at_100%_0%,rgb(255_160_150/0.45),transparent_65%),linear-gradient(150deg,#fff6ea,#fbeee9)]",
  lilac:
    "bg-[radial-gradient(70%_80%_at_100%_0%,rgb(178_140_255/0.6),transparent_65%),radial-gradient(60%_70%_at_0%_100%,rgb(255_143_214/0.4),transparent_65%),linear-gradient(150deg,#f6f0ff,#fbeefa)]",
  mint: "bg-[radial-gradient(70%_80%_at_100%_100%,rgb(140_220_190/0.55),transparent_65%),radial-gradient(60%_70%_at_0%_0%,rgb(170_200_255/0.5),transparent_65%),linear-gradient(150deg,#eefaf4,#eef2ff)]",
  rose: "bg-[radial-gradient(70%_70%_at_0%_100%,rgb(255_143_214/0.55),transparent_65%),radial-gradient(60%_60%_at_100%_0%,rgb(154_134_255/0.45),transparent_65%),linear-gradient(140deg,#fff0f7,#f3eeff)]",
} as const;

/* ------------------------------------------------------------------ Hero */

function Float({
  children,
  className,
  delay,
  drift = 8,
}: {
  children: ReactNode;
  className: string;
  delay: number;
  drift?: number;
}) {
  return (
    <motion.div
      className={cx("absolute", className)}
      initial={{ opacity: 0, y: 16, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.7, ease: EASE_OUT, delay }}
    >
      <motion.div
        animate={{ y: [0, -drift, 0] }}
        transition={{ duration: 5 + delay, repeat: Infinity, ease: "easeInOut", delay }}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

const chip = "rounded-[16px] border border-white/90 bg-white/90 px-3 py-2.5 backdrop-blur-xl";

/** The Kiviro mark at the centre, with the moments that matter to us floating around it. */
export function AboutHeroVisual() {
  return (
    <div
      aria-hidden="true"
      className={cx("relative h-[380px] overflow-hidden rounded-[28px] sm:h-[440px]", TINT.rose)}
    >
      <motion.div
        className="absolute top-1/2 left-1/2 flex h-28 w-28 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[30px] border border-white/90 bg-white/85 backdrop-blur-xl sm:h-32 sm:w-32"
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.8, ease: EASE_OUT, delay: 0.5 }}
      >
        <LogoMark className="h-14 w-14 sm:h-16 sm:w-16" />
      </motion.div>

      <Float className="top-[9%] left-[6%]" delay={0.8}>
        <div className={cx(chip, "flex items-center gap-2 text-[12px]")}>
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#e7f6ee] text-[#11743d]">
            <Icon name="shield" className="h-3.5 w-3.5" />
          </span>
          Consent recorded · 10:02
        </div>
      </Float>

      <Float className="top-[12%] right-[5%] hidden sm:block" delay={1} drift={10}>
        <div className={cx(chip, "w-[220px]")}>
          <p className="flex items-center gap-1.5 text-[11px] font-medium">
            <span className="bg-aurora flex h-5 w-5 items-center justify-center rounded-full text-white">
              <Icon name="spark" className="h-3 w-3" />
            </span>
            Suggested next
          </p>
          <p className="mt-1.5 text-[11.5px] leading-snug text-muted">
            “How did you detect duplicates, and what was the trade-off?”
          </p>
        </div>
      </Float>

      <Float className="bottom-[12%] left-[5%] hidden sm:block" delay={1.2} drift={6}>
        <div className={cx(chip, "flex items-center gap-2 text-[12px]")}>
          Testing strategy
          <Pill tone="grey" dot={false}>
            Not assessed
          </Pill>
        </div>
      </Float>

      <Float className="right-[6%] bottom-[9%]" delay={1.4} drift={9}>
        <div className={cx(chip, "flex items-center gap-2.5")}>
          <Avatar name="Hana Sato" size={30} tone={1} />
          <span className="text-[11.5px] leading-tight">
            <span className="block font-medium">Decided by Hana Sato</span>
            <span className="block text-subtle">Reasons recorded</span>
          </span>
          <Pill tone="green" dot={false}>
            Approved
          </Pill>
        </div>
      </Float>
    </div>
  );
}

/* ------------------------------------------------------------------ Beliefs */

function StructureMock() {
  const rows = [
    ["System design", 3],
    ["Ownership", 2],
    ["Testing strategy", 2],
  ] as const;
  return (
    <MockPanel title="Interview plan" subtitle="Same rubric for every candidate" icon="doc">
      <ul className="grid gap-1.5">
        {rows.map(([c, q], i) => (
          <motion.li
            key={c}
            {...enter(i)}
            className="flex items-center gap-2.5 rounded-[14px] bg-white/90 px-3 py-2 text-[12px]"
          >
            <Icon name="check" className="h-3.5 w-3.5 text-success" />
            <span className="flex-1 font-medium">{c}</span>
            <span className="text-subtle">{q} questions</span>
          </motion.li>
        ))}
      </ul>
    </MockPanel>
  );
}

function PresentMock() {
  return (
    <div className="grid gap-2">
      <MockPanel>
        <div className="flex gap-2.5 text-[12px] leading-relaxed">
          <Pill tone="green" dot={false} className="shrink-0 self-start">
            Candidate
          </Pill>
          <span>We moved invoices to a queue and made every consumer idempotent.</span>
        </div>
      </MockPanel>
      <motion.div {...enter(0, 0.6)}>
        <MockPanel>
          <p className="flex items-center gap-2 text-[12px] font-medium">
            <span className="bg-aurora flex h-6 w-6 items-center justify-center rounded-full text-white">
              <Icon name="spark" className="h-3 w-3" />
            </span>
            Suggested next
          </p>
          <p className="mt-2 text-[13px] leading-snug">
            “What was the trade-off, and how did you detect duplicates?”
          </p>
        </MockPanel>
      </motion.div>
    </div>
  );
}

function EvidenceMock() {
  return (
    <MockPanel title="Evidence · System design" subtitle="Proposed: Exceeds" icon="quote">
      <motion.div {...enter(0)} className="rounded-[14px] bg-white/90 p-3">
        <p className="text-[12px] leading-relaxed">
          “…made every consumer idempotent, so retries were safe.”
        </p>
        <div className="mt-2 flex items-center justify-between text-[10.5px] text-subtle">
          18:12
          <Pill tone="green" dot={false}>
            Matches transcript
          </Pill>
        </div>
      </motion.div>
      <motion.div
        {...enter(1)}
        className="mt-1.5 flex items-center justify-between rounded-[14px] bg-white/90 px-3 py-2.5 text-[12px]"
      >
        Testing strategy
        <Pill tone="grey" dot={false}>
          Not assessed
        </Pill>
      </motion.div>
    </MockPanel>
  );
}

function AccountableMock() {
  const [value, setValue] = useState<MockLevel | null>(null);
  useEffect(() => {
    const t = window.setInterval(() => setValue((v) => (v ? null : "Meets")), 2200);
    return () => window.clearInterval(t);
  }, []);
  return (
    <MockPanel title="Ownership" subtitle="Proposed: Meets · you decide" icon="check">
      <LevelPicker id="about-own" proposed="Meets" value={value} compact />
      <div className="mt-3 flex items-center gap-2 rounded-[14px] bg-white/90 px-3 py-2">
        <Avatar name="Hana Sato" size={24} tone={1} />
        <span className="flex-1 text-[11.5px] text-muted">
          {value ? "Confirmed by Hana Sato · 10:42" : "Waiting for the interviewer"}
        </span>
        {value ? (
          <Pill tone="green" dot={false}>
            Confirmed
          </Pill>
        ) : (
          <Pill tone="violet" dot={false}>
            Draft
          </Pill>
        )}
      </div>
    </MockPanel>
  );
}

const BELIEFS = [
  {
    title: "Interviews deserve structure",
    body: "The same competencies and rubric for every candidate. Fairer, and a better predictor of how someone will do the job.",
    tint: TINT.warm,
    mock: <StructureMock />,
  },
  {
    title: "Interviewers should be present",
    body: "When you're typing notes, you're not listening. We take the notes and suggest the next question, so you can focus on the person.",
    tint: TINT.lilac,
    mock: <PresentMock />,
  },
  {
    title: "Evidence over impressions",
    body: "A rating points to what the candidate actually said. When the evidence isn't there, the honest answer is “not assessed”, not a guess.",
    tint: TINT.mint,
    mock: <EvidenceMock />,
  },
  {
    title: "People stay accountable",
    body: "AI drafts; people decide. Every rating, report and decision is made by someone on your team, and the audit log shows who.",
    tint: TINT.rose,
    mock: <AccountableMock />,
  },
];

export function BeliefCards() {
  return (
    <div className="grid gap-5 md:grid-cols-2">
      {BELIEFS.map((b, i) => (
        <motion.article
          key={b.title}
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "0px 0px -10% 0px" }}
          transition={{ duration: 0.7, ease: EASE_OUT, delay: (i % 2) * 0.12 }}
          className="group"
        >
          <div
            className={cx(
              "flex min-h-[290px] items-center justify-center rounded-[24px] p-6 transition-transform duration-500 group-hover:-translate-y-1 sm:p-10",
              b.tint,
            )}
          >
            <div className="w-full max-w-[340px]">{b.mock}</div>
          </div>
          <h3 className="mt-5 text-[18px] font-medium tracking-[-0.02em]">{b.title}</h3>
          <p className="mt-1.5 max-w-[46ch] text-[14px] leading-relaxed text-muted">{b.body}</p>
        </motion.article>
      ))}
    </div>
  );
}

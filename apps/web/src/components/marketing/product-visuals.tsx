"use client";

import { motion } from "motion/react";
import { useEffect, useState } from "react";
import type { VisualKey } from "@/lib/content/products";
import { Icon } from "../icons";
import {
  AssessVisual,
  DecideVisual,
  InterviewVisual,
  PrepareVisual,
} from "../landing/copilot-story";
import { AddCandidateWidget, ChipCarousel, DecisionWidget } from "../landing/team-cards";
import { EASE_OUT } from "../motion/reveal";
import { Avatar, enter, MockPanel, Pill } from "./animated/app-mock";
import { cx } from "../ui";

/** Product UI visuals for module and solution pages (fictional data). */
export function ProductVisual({ k }: { k: VisualKey }) {
  switch (k) {
    case "add-candidate":
      return <AddCandidateWidget />;
    case "chips":
      return (
        <div className="rounded-[22px] bg-[radial-gradient(circle_at_20%_25%,#ffe0f2_0,transparent_40%),radial-gradient(circle_at_80%_80%,#e3b3f7_0,transparent_50%),linear-gradient(150deg,#ffc7e6,#f3a9de_50%,#d6a3f3)] p-6">
          <ChipCarousel />
        </div>
      );
    case "prepare":
      return <PrepareVisual />;
    case "plan":
      return <PlanVisual />;
    case "interview":
      return <InterviewVisual />;
    case "coverage":
      return <CoverageVisual />;
    case "desktop":
      return <DesktopVisual />;
    case "recovery":
      return <RecoveryVisual />;
    case "assess":
      return <AssessVisual />;
    case "evidence":
      return <EvidenceVisual />;
    case "decide":
      return <DecideVisual />;
    case "decision":
      return <DecisionWidget />;
  }
}

function PlanVisual() {
  const rows = [
    { c: "System design", q: 3, mins: 15, who: "Alex Lee" },
    { c: "Ownership", q: 2, mins: 10, who: "Alex Lee" },
    { c: "Testing strategy", q: 2, mins: 10, who: "Jonas Kim" },
    { c: "Collaboration", q: 2, mins: 8, who: "Jonas Kim" },
  ];
  return (
    <MockPanel
      title="Interview plan"
      subtitle="Senior Backend Engineer · 45 min"
      right={<Pill tone="green">All covered</Pill>}
    >
      <ul className="grid gap-1.5">
        {rows.map((r, i) => (
          <motion.li
            key={r.c}
            {...enter(i, 0.1, 0.1)}
            className="flex items-center gap-3 rounded-[14px] bg-white/90 px-3 py-2.5 text-[12.5px]"
          >
            <span className="flex-1 font-medium">{r.c}</span>
            <span className="text-subtle">{r.q} questions</span>
            <Pill tone="grey" dot={false}>
              {r.mins} min
            </Pill>
            <Avatar name={r.who} size={24} />
          </motion.li>
        ))}
      </ul>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
        <motion.div
          className="h-full rounded-full bg-ink"
          initial={{ width: "0%" }}
          whileInView={{ width: "100%" }}
          viewport={{ once: true }}
          transition={{ duration: 1.6, ease: EASE_OUT, delay: 0.5 }}
        />
      </div>
    </MockPanel>
  );
}

function CoverageVisual() {
  const comps = [
    "System design",
    "Ownership",
    "Testing",
    "Collaboration",
    "Communication",
    "Delivery",
  ];
  const [filled, setFilled] = useState(1);
  useEffect(() => {
    const t = setInterval(() => setFilled((f) => (f >= comps.length ? 1 : f + 1)), 1100);
    return () => clearInterval(t);
  }, [comps.length]);
  return (
    <MockPanel
      title="Coverage"
      subtitle="Live, as the conversation moves"
      right={
        <span className="text-[22px] leading-none font-light tracking-[-0.04em] tabular-nums">
          {filled}
          <span className="text-[13px] text-subtle">/{comps.length}</span>
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-1.5">
        {comps.map((c, i) => {
          const on = i < filled;
          return (
            <motion.div
              key={c}
              animate={{ backgroundColor: on ? "#e7f6ee" : "rgba(255,255,255,0.9)" }}
              transition={{ duration: 0.4 }}
              className={cx(
                "flex items-center gap-2 rounded-[14px] px-3 py-2.5 text-[12px] font-medium",
                on ? "text-[#11743d]" : "border border-dashed border-line-strong text-muted",
              )}
            >
              <Icon name={on ? "check" : "plus"} className="h-3.5 w-3.5" />
              {c}
            </motion.div>
          );
        })}
      </div>
      <div className="mt-3 flex items-center gap-2 rounded-[14px] bg-white/90 px-3 py-2 text-[11.5px]">
        <span className="bg-aurora flex h-6 w-6 items-center justify-center rounded-full text-white">
          <Icon name="spark" className="h-3 w-3" />
        </span>
        <span className="text-muted">
          Next: ask about{" "}
          <span className="font-medium text-ink">{comps[Math.min(filled, comps.length - 1)]}</span>
        </span>
      </div>
    </MockPanel>
  );
}

function DesktopVisual() {
  const [sec, setSec] = useState(1122);
  useEffect(() => {
    const t = setInterval(() => setSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  return (
    <MockPanel
      title="Interview · Maya Okafor"
      subtitle="Desktop copilot · Final round"
      right={
        <Pill tone="red">
          {mm}:{ss}
        </Pill>
      }
    >
      <div className="grid gap-2">
        <div className="flex items-center gap-2 rounded-[14px] bg-[#e7f6ee] px-3 py-2 text-[12px] font-medium text-[#11743d]">
          <Icon name="shield" className="h-4 w-4" /> Consent recorded at 10:02
        </div>
        {[
          { label: "Interviewer · microphone", c: "bg-ink" },
          { label: "Candidate · system audio", c: "bg-aurora-violet" },
        ].map((ch, i) => (
          <div key={ch.label} className="rounded-[14px] bg-white/90 px-3 py-2">
            <p className="text-[10.5px] text-subtle">{ch.label}</p>
            <div className="mt-1 flex h-7 items-center gap-[3px]">
              {Array.from({ length: 40 }, (_, j) => (
                <motion.span
                  key={j}
                  className={cx("w-[3px] rounded-full", ch.c)}
                  animate={{ height: [4, 6 + ((j * (i + 3) * 7) % 20), 4] }}
                  transition={{
                    duration: 1.2 + ((j * 13) % 7) / 10,
                    repeat: Infinity,
                    ease: "easeInOut",
                    delay: (j % 9) / 10,
                  }}
                />
              ))}
            </div>
          </div>
        ))}
        <div className="flex items-center justify-between rounded-[14px] bg-white/90 px-3 py-2 text-[11.5px]">
          <span className="text-muted">Upload after the interview</span>
          <Pill tone="violet" dot={false}>
            Encrypted · resumable
          </Pill>
        </div>
      </div>
    </MockPanel>
  );
}

function RecoveryVisual() {
  const segs = [
    { w: 22, kind: "ok" },
    { w: 8, kind: "gap" },
    { w: 34, kind: "ok" },
    { w: 6, kind: "gap" },
    { w: 30, kind: "ok" },
  ] as const;
  return (
    <MockPanel title="Session timeline" subtitle="48 min · two network gaps" icon="clock">
      <div className="grid gap-2">
        <div className="rounded-[14px] bg-white/90 px-3 py-2.5">
          <p className="mb-1.5 text-[10.5px] text-subtle">Live transcript</p>
          <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
            {segs.map((s, i) => (
              <span
                key={i}
                style={{ width: `${s.w}%` }}
                className={cx("rounded-full", s.kind === "ok" ? "bg-ink" : "bg-[#fff3df]")}
              />
            ))}
          </div>
        </div>
        <div className="rounded-[14px] bg-white/90 px-3 py-2.5">
          <p className="mb-1.5 text-[10.5px] text-subtle">After recovery</p>
          <div className="flex h-2.5 overflow-hidden rounded-full bg-ink/[0.07]">
            <motion.span
              className="h-full rounded-full bg-ink"
              initial={{ width: "0%" }}
              whileInView={{ width: "100%" }}
              viewport={{ once: true }}
              transition={{ duration: 1.8, ease: EASE_OUT, delay: 0.3 }}
            />
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2 text-[12px] text-muted">
        <Pill tone="green">Recovered</Pill>3 min filled in from the recording
      </div>
    </MockPanel>
  );
}

function EvidenceVisual() {
  return (
    <MockPanel
      title="Evidence · System design"
      subtitle="Proposed: Exceeds · weight 3"
      icon="quote"
    >
      <div className="grid gap-2">
        {[
          { t: "18:12", q: "…made every consumer idempotent, so retries were safe." },
          { t: "21:40", q: "We traded strict ordering for throughput and documented why." },
        ].map((e, i) => (
          <motion.div key={e.t} {...enter(i, 0.15, 0.2)} className="rounded-[14px] bg-white/90 p-3">
            <p className="text-[12.5px] leading-relaxed">“{e.q}”</p>
            <div className="mt-2 flex items-center justify-between text-[10.5px]">
              <span className="flex items-center gap-1 text-subtle">
                <Icon name="clock" className="h-3 w-3" /> {e.t}
              </span>
              <Pill tone="green" dot={false}>
                Matches transcript
              </Pill>
            </div>
          </motion.div>
        ))}
      </div>
    </MockPanel>
  );
}

"use client";

import { motion, useInView } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../../icons";
import { EASE_OUT } from "../../motion/reveal";
import { cx } from "../../ui";
import { LevelPicker, type MockLevel, Pill, ScorePill, ScoreRing, type Tone } from "./app-mock";
import { Avatar, Chip, Frame } from "./kit";
import { StepSequence } from "./step-sequence";

/**
 * Animated "How it works" scenes, one per product module, three states each. Every scene is a
 * different piece of product UI in motion (fictional data).
 */
export function ProductScene({ slug, step }: { slug: string; step: number }) {
  const scenes: Record<string, ((s: number) => ReactNode) | undefined> = {
    candidates: (s) =>
      [<RoleBuilder key="a" />, <CvExtract key="b" />, <PipelineBoard key="c" />][s],
    preparation: (s) =>
      [<BriefingMatch key="a" />, <PlanBuild key="b" />, <PanelShare key="c" />][s],
    copilot: (s) => [<ConsentGate key="a" />, <LiveSuggest key="b" />, <CoverageFill key="c" />][s],
    "desktop-app": (s) =>
      [<AppBriefing key="a" />, <DualChannel key="b" />, <UploadSync key="c" />][s],
    ratings: (s) =>
      [<ProposedLevels key="a" />, <EvidencePlayback key="b" />, <ConfirmCascade key="c" />][s],
    reports: (s) =>
      [<ReportDraft key="a" />, <ApproveShare key="b" />, <CompareDecide key="c" />][s],
  };
  return <>{scenes[slug]?.(step) ?? null}</>;
}

/* ------------------------------------------------------------------------------------------ */

function Win({ title, icon, children }: { title: string; icon: IconName; children: ReactNode }) {
  return (
    <Frame title={title} action={icon}>
      {children}
    </Frame>
  );
}

const pop = (i: number, base = 0.15) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.45, ease: EASE_OUT, delay: base + i * 0.18 },
});

function Typing({ text, delay = 0, speed = 28 }: { text: string; delay?: number; speed?: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    let i = 0;
    let iv: number | undefined;
    const start = window.setTimeout(() => {
      iv = window.setInterval(() => {
        i++;
        setN(i);
        if (i >= text.length && iv) window.clearInterval(iv);
      }, speed);
    }, delay * 1000);
    return () => {
      window.clearTimeout(start);
      if (iv) window.clearInterval(iv);
    };
  }, [text, delay, speed]);
  return (
    <>
      {text.slice(0, n)}
      {n < text.length ? (
        <span className="ml-px inline-block h-[1em] w-px animate-pulse bg-ink align-middle" />
      ) : null}
    </>
  );
}

/* Candidates ------------------------------------------------------------------------------- */

function RoleBuilder() {
  const musts = ["Distributed systems", "Payments", "Team lead"];
  return (
    <Win title="New role" icon="roles">
      <p className="text-[10.5px] text-subtle">Title</p>
      <p className="mt-1 rounded-[12px] bg-white/90 px-3 py-2 text-[13px] font-medium">
        <Typing text="Senior Backend Engineer" />
      </p>
      <p className="mt-4 text-[10.5px] text-subtle">Must-haves</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {musts.map((m, i) => (
          <motion.span
            key={m}
            {...pop(i, 0.9)}
            className="rounded-full bg-ink px-2.5 py-1 text-[11.5px] text-white"
          >
            {m}
          </motion.span>
        ))}
      </div>
      <p className="mt-4 text-[10.5px] text-subtle">Rubric</p>
      {["System design", "Ownership", "Testing"].map((c, i) => (
        <motion.div
          key={c}
          {...pop(i, 1.6)}
          className="mt-1.5 flex items-center justify-between rounded-[12px] bg-white/90 px-3 py-1.5 text-[12px]"
        >
          {c}
          <span className="flex gap-0.5">
            {[1, 2, 3, 4].map((d) => (
              <span key={d} className="h-1.5 w-3 rounded-full bg-ink/15" />
            ))}
          </span>
        </motion.div>
      ))}
    </Win>
  );
}

function CvExtract() {
  const fields = [
    { k: "Name", v: "Maya Rahman" },
    { k: "Experience", v: "6 years · payments" },
    { k: "Skills", v: "Go, Kafka, Postgres" },
  ];
  return (
    <div aria-hidden="true" className="grid grid-cols-[0.8fr_1fr] items-center gap-4">
      <div className="relative overflow-hidden rounded-[14px] border border-white/80 bg-white/95 p-3">
        {Array.from({ length: 9 }, (_, i) => (
          <span
            key={i}
            className="mb-2 block h-1.5 rounded-full bg-ink/10"
            style={{ width: `${55 + ((i * 37) % 45)}%` }}
          />
        ))}
        <motion.span
          className="absolute inset-x-0 h-6 bg-ink/[0.06]"
          initial={{ top: 0 }}
          animate={{ top: ["0%", "85%", "0%"] }}
          transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
        />
        <p className="mt-1 text-[10px] text-subtle">cv.pdf</p>
      </div>
      <div className="space-y-2">
        {fields.map((f, i) => (
          <motion.div
            key={f.k}
            initial={{ opacity: 0, x: -24 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.4 + i * 0.35 }}
            className="rounded-[14px] border border-white/80 bg-white/95 px-3 py-2"
          >
            <p className="text-[10px] text-subtle">{f.k}</p>
            <p className="text-[12.5px] font-medium">{f.v}</p>
            <p className="text-[9.5px] text-accent">from CV · p.1</p>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

function PipelineBoard() {
  const [moved, setMoved] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setMoved(true), 900);
    return () => window.clearTimeout(t);
  }, []);
  const cols = ["Screening", "Interview", "Offer"];
  const card = (name: string, highlight = false) => (
    <motion.div
      layout
      layoutId={highlight ? "moving" : undefined}
      transition={{ type: "spring", stiffness: 260, damping: 26 }}
      className={cx(
        "rounded-[12px] px-2.5 py-2 text-[11.5px] font-medium",
        highlight ? "bg-white text-ink ring-2 ring-accent/40" : "bg-white/90",
      )}
    >
      {name}
    </motion.div>
  );
  return (
    <div aria-hidden="true" className="grid grid-cols-3 gap-2.5">
      {cols.map((c) => (
        <div
          key={c}
          className="min-h-[220px] rounded-[14px] border border-white/70 bg-white/50 p-2"
        >
          <p className="mb-2 px-1 text-[10.5px] font-medium text-subtle">{c}</p>
          <div className="space-y-1.5">
            {c === "Screening" ? (
              <>
                {!moved && card("Maya R.", true)}
                {card("Leo K.")}
                {card("Ana P.")}
              </>
            ) : null}
            {c === "Interview" ? (
              <>
                {card("Sam T.")}
                {moved && card("Maya R.", true)}
              </>
            ) : null}
            {c === "Offer" ? card("Iris W.") : null}
          </div>
        </div>
      ))}
    </div>
  );
}

/* Preparation ------------------------------------------------------------------------------ */

function BriefingMatch() {
  const rows = [
    { req: "Distributed systems", ok: true, note: "Billing platform, 4 yrs" },
    { req: "Payments domain", ok: true, note: "PSP integrations" },
    { req: "Team leadership", ok: false, note: "Probe: team size?" },
  ];
  return (
    <Win title="Briefing · CV vs role" icon="doc">
      {rows.map((r, i) => (
        <motion.div
          key={r.req}
          {...pop(i, 0.2)}
          className="mb-1.5 flex items-center gap-3 rounded-[14px] bg-white/90 px-3 py-2.5 last:mb-0"
        >
          <motion.span
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: "spring", stiffness: 400, damping: 18, delay: 0.5 + i * 0.18 }}
            className={cx(
              "flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold",
              r.ok ? "bg-success-soft text-success" : "bg-warning-soft text-warning",
            )}
          >
            {r.ok ? "✓" : "?"}
          </motion.span>
          <span className="flex-1 text-[12.5px] font-medium">{r.req}</span>
          <Chip tone={r.ok ? "green" : "amber"}>{r.note}</Chip>
        </motion.div>
      ))}
    </Win>
  );
}

function PlanBuild() {
  const groups = [
    {
      c: "System design",
      q: ["Walk me through the billing redesign", "How did you handle retries?"],
    },
    { c: "Ownership", q: ["Tell me about an incident you led"] },
  ];
  let k = 0;
  return (
    <Win title="Question plan" icon="reports">
      {groups.map((g) => (
        <div key={g.c} className="mb-3 last:mb-0">
          <p className="text-[10.5px] font-medium text-subtle">{g.c}</p>
          {g.q.map((q) => (
            <motion.p
              key={q}
              {...pop(k++, 0.2)}
              className="mt-1.5 flex items-center gap-2 rounded-[14px] bg-white/90 px-3 py-2.5 text-[12px]"
            >
              <Icon name="spark" className="h-3.5 w-3.5 shrink-0 text-accent" />
              {q}
            </motion.p>
          ))}
        </div>
      ))}
    </Win>
  );
}

function PanelShare() {
  const people = [
    { i: "AL", c: "System design" },
    { i: "JK", c: "Ownership" },
    { i: "RM", c: "Collaboration" },
  ];
  return (
    <div aria-hidden="true" className="space-y-3">
      <Win title="Panel" icon="team">
        {people.map((p, i) => (
          <motion.div key={p.i} {...pop(i, 0.2)} className="flex items-center gap-3 py-1.5">
            <Avatar name={p.i.split("").join(" ")} size={28} tone={i + 1} />
            <motion.span
              initial={{ width: 0 }}
              animate={{ width: "100%" }}
              transition={{ duration: 0.6, ease: EASE_OUT, delay: 0.5 + i * 0.2 }}
              className="h-px flex-1 bg-line-strong"
            />
            <span className="rounded-full bg-[#f0ebff] px-2.5 py-1 text-[11.5px] text-[#4c22c9]">
              {p.c}
            </span>
          </motion.div>
        ))}
      </Win>
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.5, ease: EASE_OUT, delay: 1.4 }}
        className="flex items-center gap-2 rounded-[18px] bg-[#e7f6ee] px-4 py-3 text-[12.5px] font-medium text-[#11743d]"
      >
        <Icon name="check" className="h-4 w-4" strokeWidth={2.4} /> Plan shared with the panel
      </motion.div>
    </div>
  );
}

/* Copilot ---------------------------------------------------------------------------------- */

function ConsentGate() {
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setChecked(true), 900);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <Win title="Before you start" icon="shield">
      <p className="text-[13px] leading-relaxed text-muted">
        Tell the candidate the interview is recorded and transcribed to support a fair assessment.
      </p>
      <div className="mt-4 flex items-center gap-3 rounded-[14px] bg-white/90 px-3 py-3 text-[12.5px]">
        <motion.span
          animate={{ backgroundColor: checked ? "#0d0d10" : "#ffffff" }}
          className="flex h-5 w-5 items-center justify-center rounded-md border border-ink text-white"
        >
          {checked ? <Icon name="check" className="h-3.5 w-3.5" strokeWidth={2.6} /> : null}
        </motion.span>
        The candidate agreed to recording
      </div>
      <motion.div
        animate={{ opacity: checked ? 1 : 0.35, scale: checked ? [1, 1.04, 1] : 1 }}
        transition={{ duration: 0.5, delay: checked ? 0.4 : 0 }}
        className="mt-4 flex items-center justify-center gap-2 rounded-full bg-ink py-2.5 text-[12.5px] font-medium text-white"
      >
        <span className="h-2 w-2 rounded-full bg-danger" /> Start recording
      </motion.div>
    </Win>
  );
}

function LiveSuggest() {
  return (
    <div aria-hidden="true" className="space-y-3">
      <Win title="Live transcript" icon="mic">
        <p className="text-[12.5px] leading-relaxed">
          <span className="mr-2 rounded bg-success-soft px-1.5 py-0.5 text-[10px] font-semibold text-success">
            Candidate
          </span>
          <Typing text="We made every consumer idempotent, so retries were safe…" speed={32} />
        </p>
      </Win>
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.55, ease: EASE_OUT, delay: 2 }}
        className="rounded-2xl border border-white/90 p-0"
      >
        <div className="rounded-[15px] bg-white p-4">
          <p className="flex items-center gap-1.5 text-[11px] font-medium text-accent">
            <Icon name="spark" className="h-3.5 w-3.5" /> Suggested next
          </p>
          <p className="mt-1.5 text-[13.5px]">
            “How did you detect duplicates, and what was the trade-off?”
          </p>
        </div>
      </motion.div>
    </div>
  );
}

function CoverageFill() {
  const comps = [
    "System design",
    "Ownership",
    "Testing",
    "Collaboration",
    "Communication",
    "Delivery",
  ];
  return (
    <Win title="Coverage" icon="check">
      <div className="grid grid-cols-2 gap-2">
        {comps.map((c, i) => (
          <motion.div
            key={c}
            initial={{ backgroundColor: "#f7f7f5", color: "#545862" }}
            animate={i < 4 ? { backgroundColor: "#0d0d10", color: "#ffffff" } : {}}
            transition={{ duration: 0.4, delay: 0.3 + i * 0.4 }}
            className="flex items-center gap-2 rounded-[14px] px-3 py-2.5 text-[12px] font-medium"
          >
            <Icon name={i < 4 ? "check" : "plus"} className="h-3.5 w-3.5" strokeWidth={2.2} />
            {c}
          </motion.div>
        ))}
      </div>
      <motion.p {...pop(0, 2)} className="mt-3 text-[11.5px] text-muted">
        2 left: ask about <span className="font-medium text-ink">Communication</span> next
      </motion.p>
    </Win>
  );
}

/* Desktop app ------------------------------------------------------------------------------ */

function AppBriefing() {
  return (
    <Win title="Interview · Maya R. · 10:00" icon="desktop">
      <div className="grid grid-cols-[1fr_1.4fr] gap-3">
        <motion.div {...pop(0)} className="rounded-[14px] bg-white/90 p-3">
          <Avatar name="Maya Rahman" size={38} tone={1} />
          <p className="mt-2 text-[12px] font-medium">Maya Rahman</p>
          <p className="text-[10.5px] text-subtle">Senior Backend</p>
        </motion.div>
        <div className="space-y-1.5">
          {["Briefing", "Question plan", "Rubric"].map((t, i) => (
            <motion.div
              key={t}
              {...pop(i, 0.3)}
              className="flex items-center justify-between rounded-[12px] bg-white/90 px-3 py-2 text-[12px]"
            >
              {t}
              <Icon name="check" className="h-3.5 w-3.5 text-success" strokeWidth={2.4} />
            </motion.div>
          ))}
        </div>
      </div>
    </Win>
  );
}

function DualChannel() {
  return (
    <Win title="Recording · 18:42" icon="mic">
      {[
        { label: "Interviewer · microphone", c: "bg-ink" },
        { label: "Candidate · system audio", c: "bg-[#8b6cf0]" },
      ].map((ch, i) => (
        <div key={ch.label} className="mb-3 last:mb-0">
          <p className="text-[10.5px] text-subtle">{ch.label}</p>
          <div className="mt-1 flex h-10 items-center gap-[3px]">
            {Array.from({ length: 46 }, (_, j) => (
              <motion.span
                key={j}
                className={cx("w-[3px] rounded-full", ch.c)}
                animate={{ height: [4, 8 + ((j * (i + 3) * 7) % 26), 4] }}
                transition={{
                  duration: 1 + ((j * 13) % 7) / 10,
                  repeat: Infinity,
                  ease: "easeInOut",
                  delay: (j % 9) / 10,
                }}
              />
            ))}
          </div>
        </div>
      ))}
    </Win>
  );
}

function UploadSync() {
  const [done, setDone] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setDone(true), 2300);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <Win title="Finishing up" icon="upload">
      <div className="flex items-center justify-between text-[12px]">
        <span>recording.webm · 212 MB</span>
        <span className="text-subtle">{done ? "Uploaded" : "Uploading…"}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface">
        <motion.div
          className="h-full bg-ink"
          initial={{ width: "0%" }}
          animate={{ width: "100%" }}
          transition={{ duration: 2.2, ease: "easeInOut" }}
        />
      </div>
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: done ? 1 : 0, scale: done ? 1 : 0.9 }}
        transition={{ duration: 0.4, ease: EASE_OUT }}
        className="mt-4 flex items-center gap-2 rounded-[14px] bg-success-soft px-3 py-2.5 text-[12.5px] font-medium text-success"
      >
        <Icon name="check" className="h-4 w-4" strokeWidth={2.4} /> Synced · 48 min · consent
        recorded
      </motion.div>
    </Win>
  );
}

/* Ratings ---------------------------------------------------------------------------------- */

function ProposedLevels() {
  const rows: [string, MockLevel][] = [
    ["System design", "Exceeds"],
    ["Ownership", "Meets"],
    ["Testing", "Partially meets"],
  ];
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setShown((n) => Math.min(rows.length, n + 1)), 650);
    return () => window.clearInterval(t);
  }, [rows.length]);
  return (
    <Win title="Proposed ratings" icon="scale">
      <div className="grid gap-1.5">
        {rows.map(([c, lvl], i) => (
          <div key={c} className="rounded-[14px] bg-white/90 p-2.5">
            <p className="mb-2 flex items-center justify-between text-[12px] font-medium">
              {c}
              <span className="text-[10.5px] font-normal text-subtle">
                Proposed: <span className="font-medium text-accent-strong">{lvl}</span>
              </span>
            </p>
            <LevelPicker id={`pl-${i}`} proposed={lvl} value={i < shown ? lvl : null} compact />
          </div>
        ))}
      </div>
    </Win>
  );
}

function EvidencePlayback() {
  return (
    <Win title="Evidence · System design" icon="quote">
      <div className="relative h-1.5 rounded-full bg-surface">
        <motion.span
          className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full bg-ink"
          initial={{ left: "10%" }}
          animate={{ left: "62%" }}
          transition={{ duration: 1.6, ease: EASE_OUT, delay: 0.3 }}
        />
        <span className="absolute top-0 left-[60%] h-1.5 w-[8%] rounded-full bg-ink/30" />
      </div>
      <motion.div {...pop(0, 1.4)} className="mt-4 rounded-[14px] bg-white/90 p-3">
        <p className="text-[13px] leading-relaxed">
          “…made every consumer idempotent, so retries were safe.”
        </p>
        <p className="mt-2 flex items-center justify-between text-[10.5px]">
          <span className="text-subtle">18:12</span>
          <span className="font-medium text-success">Matches transcript</span>
        </p>
      </motion.div>
    </Win>
  );
}

function ConfirmCascade() {
  return (
    <Win title="Confirm each rating" icon="check">
      {["System design", "Ownership", "Testing"].map((c, i) => (
        <div
          key={c}
          className="mb-1.5 flex items-center justify-between rounded-[14px] bg-white/90 px-3 py-2.5 last:mb-0"
        >
          <span className="text-[12.5px] font-medium">{c}</span>
          <motion.span
            initial={{ backgroundColor: "#0d0d10", color: "#ffffff" }}
            animate={{ backgroundColor: "#e5f5eb", color: "#11743d" }}
            transition={{ duration: 0.3, delay: 0.6 + i * 0.5 }}
            className="rounded-full px-3 py-1 text-[11px] font-medium"
          >
            <span className="inline-flex items-center gap-1">
              <Icon name="check" className="h-3 w-3" strokeWidth={2.4} /> Confirmed
            </span>
          </motion.span>
        </div>
      ))}
    </Win>
  );
}

/* Reports ---------------------------------------------------------------------------------- */

function ReportDraft() {
  const sections = ["Summary", "System design · Level 3", "Ownership · Level 3", "Open questions"];
  return (
    <Win title="Report · draft" icon="reports">
      {sections.map((s, i) => (
        <motion.div key={s} {...pop(i, 0.2)} className="mb-3 last:mb-0">
          <p className="text-[12px] font-medium">{s}</p>
          <motion.span
            initial={{ width: 0 }}
            animate={{ width: `${70 + ((i * 23) % 30)}%` }}
            transition={{ duration: 0.7, ease: EASE_OUT, delay: 0.35 + i * 0.18 }}
            className="mt-1.5 block h-1.5 rounded-full bg-ink/10"
          />
          <motion.span
            initial={{ width: 0 }}
            animate={{ width: `${45 + ((i * 17) % 35)}%` }}
            transition={{ duration: 0.7, ease: EASE_OUT, delay: 0.45 + i * 0.18 }}
            className="mt-1 block h-1.5 rounded-full bg-ink/10"
          />
        </motion.div>
      ))}
    </Win>
  );
}

function ApproveShare() {
  return (
    <div aria-hidden="true" className="space-y-3">
      <Win title="Report · Maya R." icon="reports">
        <motion.div
          initial={{ scale: 1.4, opacity: 0, rotate: -8 }}
          animate={{ scale: 1, opacity: 1, rotate: -4 }}
          transition={{ type: "spring", stiffness: 300, damping: 16, delay: 0.4 }}
          className="flex items-center gap-3 rounded-[14px] bg-white/90 p-2.5"
        >
          <ScoreRing value={85} size={40} stroke={4} />
          <span className="flex-1 text-[12px] font-medium">Confirmed score</span>
          <Pill tone="green" dot={false}>
            Approved
          </Pill>
        </motion.div>
        <p className="mt-3 text-[11.5px] text-muted">Approved by Alex L. · version 2</p>
      </Win>
      <motion.div
        {...pop(0, 1.1)}
        className="flex items-center gap-2 rounded-[14px] border border-white/80 bg-white/95 p-2 pl-3 text-[11.5px]"
      >
        <Icon name="globe" className="h-4 w-4 text-subtle" />
        <span className="flex-1 truncate font-mono text-muted">kiviro.app/r/8f2k…</span>
        <motion.span
          initial={{ backgroundColor: "#0d0d10" }}
          animate={{ backgroundColor: ["#0d0d10", "#11743d"] }}
          transition={{ duration: 0.3, delay: 2 }}
          className="rounded-full px-3 py-1.5 text-[11px] font-medium text-white"
        >
          Copied
        </motion.span>
      </motion.div>
    </div>
  );
}

function CompareDecide() {
  const people: { n: string; score: number | null; v: MockLevel[] }[] = [
    { n: "Priya Nair", score: 90, v: ["Exceeds", "Meets", "Not assessed"] },
    { n: "Arjun Mehta", score: 84, v: ["Meets", "Exceeds", "Meets"] },
  ];
  const tone: Record<MockLevel, Tone> = {
    Exceeds: "green",
    Meets: "blue",
    "Partially meets": "amber",
    Below: "red",
    "Not assessed": "grey",
  };
  return (
    <div aria-hidden="true" className="space-y-3">
      <Win title="Compare" icon="team">
        <div className="grid gap-1.5">
          {people.map((p, i) => (
            <motion.div
              key={p.n}
              {...pop(i, 0.2)}
              className="flex items-center gap-2 rounded-[14px] bg-white/90 px-2.5 py-2"
            >
              <Avatar name={p.n} size={26} />
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{p.n}</span>
              <ScorePill value={p.score} />
              <span className="hidden gap-1 sm:flex">
                {p.v.map((l, j) => (
                  <Pill key={j} tone={tone[l]} dot={false} className="text-[10px]">
                    {l === "Not assessed" ? "n/a" : l}
                  </Pill>
                ))}
              </span>
            </motion.div>
          ))}
        </div>
      </Win>
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: EASE_OUT, delay: 1.2 }}
        className="flex items-center gap-2.5 rounded-[18px] border border-white/90 bg-white/85 px-3.5 py-3 text-[12px]"
      >
        <Pill tone="pink">Offer</Pill>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">Decision recorded: Arjun Mehta</span>
          <span className="block text-[11px] text-subtle">
            Strongest system design evidence; testing covered.
          </span>
        </span>
      </motion.div>
    </div>
  );
}

/** "How it works" for a product module: the step sequence driving that module's scenes. */
export function ProductHowItWorks({
  slug,
  steps,
}: {
  slug: string;
  steps: { title: string; body: string }[];
}) {
  return <StepSequence steps={steps} scene={(i) => <ProductScene slug={slug} step={i} />} />;
}

const WORKFLOW_TINTS = [
  "bg-[radial-gradient(70%_80%_at_0%_100%,rgb(255_196_110/0.75),transparent_65%),radial-gradient(60%_70%_at_100%_0%,rgb(255_160_150/0.45),transparent_65%),linear-gradient(150deg,#fff6ea,#fbeee9)]",
  "bg-[radial-gradient(70%_80%_at_100%_0%,rgb(178_140_255/0.6),transparent_65%),radial-gradient(60%_70%_at_0%_100%,rgb(255_143_214/0.4),transparent_65%),linear-gradient(150deg,#f6f0ff,#fbeefa)]",
  "bg-[radial-gradient(70%_80%_at_100%_100%,rgb(140_220_190/0.55),transparent_65%),radial-gradient(60%_70%_at_0%_0%,rgb(170_200_255/0.5),transparent_65%),linear-gradient(150deg,#eefaf4,#eef2ff)]",
];

/**
 * An audience's workflow as live product screens (landing "Build your team" style): each stage is
 * a tinted card running a real piece of product UI. Stages play in turn; the active one replays
 * its animation and fills a progress line under its title.
 */
export function WorkflowShowcase({
  stages,
  duration = 4800,
}: {
  stages: { title: string; body: string; scene: { slug: string; step: number } }[];
  duration?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { amount: 0.3 });
  const [active, setActive] = useState(0);
  const [cycle, setCycle] = useState(0);
  useEffect(() => {
    if (!inView) return;
    const t = window.setTimeout(() => {
      setActive((a) => (a + 1) % stages.length);
      setCycle((c) => c + 1);
    }, duration);
    return () => window.clearTimeout(t);
  }, [active, inView, duration, stages.length]);

  return (
    <div ref={ref} className="grid gap-5 md:grid-cols-3">
      {stages.map((st, i) => {
        const on = i === active;
        return (
          <motion.article
            key={st.title}
            initial={{ opacity: 0, y: 28, filter: "blur(8px)" }}
            whileInView={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            viewport={{ once: true }}
            transition={{ duration: 0.9, ease: EASE_OUT, delay: i * 0.15 }}
            onMouseEnter={() => {
              setActive(i);
              setCycle((c) => c + 1);
            }}
            className="group cursor-default"
          >
            <div
              className={cx(
                "relative flex h-[380px] items-center justify-center overflow-hidden rounded-[24px] p-5 transition-[opacity,transform] duration-700",
                WORKFLOW_TINTS[i % WORKFLOW_TINTS.length],
                on ? "opacity-100" : "opacity-70 saturate-[0.85]",
              )}
            >
              <div className="w-full">
                {/* Re-mount the active scene so its animation replays each time it's active. */}
                <div key={on ? `on-${cycle}` : "idle"}>
                  <ProductScene slug={st.scene.slug} step={st.scene.step} />
                </div>
              </div>
            </div>
            <h3 className="mt-5 text-[17px] font-medium tracking-[-0.02em]">{st.title}</h3>
            <p className="mt-1 text-[14px] leading-relaxed text-muted">{st.body}</p>
            <span className="mt-4 block h-[2px] overflow-hidden rounded-full bg-line">
              {on && inView ? (
                <motion.span
                  key={`bar-${cycle}`}
                  className="bg-aurora block h-full origin-left"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: duration / 1000, ease: "linear" }}
                />
              ) : null}
            </span>
          </motion.article>
        );
      })}
    </div>
  );
}

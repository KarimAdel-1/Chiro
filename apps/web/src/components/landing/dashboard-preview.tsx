"use client";

import { AnimatePresence, motion, useInView } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../icons";
import { LogoMark } from "../logo";
import { CountUp } from "../motion/count-up";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";

/**
 * A miniature of the real Kiviro dashboard (same shell, panels and widgets as /app): round icon
 * navigation, the Ask Copilot card, the week schedule, big stats, the role × stage grid, pipeline,
 * to-do list and hiring-ratio gauge. Fictional data; plays once when scrolled into view, then the
 * schedule and the copilot prompt keep cycling.
 */

const NAV: IconName[] = ["home", "candidates", "roles", "interviews", "reports"];

const DAYS = [
  { w: "M", d: 16 },
  { w: "T", d: 17 },
  { w: "W", d: 18 },
  { w: "T", d: 19 },
  { w: "F", d: 20 },
  { w: "S", d: 21 },
];

const AGENDA: Record<number, { t: string; title: string }[]> = {
  2: [
    { t: "09:30", title: "Screening with Sofia Rossi" },
    { t: "14:00", title: "Technical with Daniel Reyes" },
  ],
  3: [
    { t: "10:00", title: "Final round with Maya Okafor" },
    { t: "13:30", title: "Portfolio review, Lena F." },
    { t: "16:30", title: "Case study with Amara D." },
  ],
  4: [{ t: "11:00", title: "Screening with Noah Bennett" }],
};
const DAY_CYCLE = [3, 4, 2];

const PROMPTS = [
  "Which competencies are least covered?",
  "Draft questions for Daniel's interview",
  "Summarise my pipeline by stage",
];

const ROLES: { title: string; meta: string; cells: (number | null)[] }[] = [
  {
    title: "Senior Frontend Engineer",
    meta: "Full time • Engineering",
    cells: [124, 4, 2, null, 1],
  },
  { title: "Backend Engineer", meta: "Full time • Engineering", cells: [134, 3, null, 1, null] },
  { title: "Product Designer", meta: "Full time • Design", cells: [54, 2, 1, null, null] },
  { title: "Data Analyst", meta: "Contract • Data", cells: [40, 1, null, null, null] },
];
const STAGE_COLS = ["Applied", "Interviewing", "Assessment", "Offer sent", "Hired"];

const PIPELINE = [
  { label: "Applications", value: 38, tone: "bg-[#ff8a7a]" },
  { label: "In interviews", value: 29, tone: "bg-[#7fd6a6]" },
  { label: "Assessment", value: 24, tone: "bg-[#f5d84a]" },
  { label: "Offers", value: 9, tone: "bg-[#8fc2ff]" },
];

const TODO = [
  { who: "PN", what: "Review the System design report", meta: "Priya Nair · needs review" },
  { who: "DR", what: "Prepare today's technical interview", meta: "Daniel Reyes · 14:00" },
  { who: "AD", what: "Confirm proposed ratings", meta: "Amara Diallo · 2 of 3" },
];
const AVATAR_TONES = [
  "bg-[linear-gradient(135deg,#ffd1e6,#ffb3d4)] text-[#8a1f57]",
  "bg-[linear-gradient(135deg,#ded6ff,#c4b5ff)] text-[#3d2a99]",
  "bg-[linear-gradient(135deg,#d6e4ff,#b9ccff)] text-[#23408f]",
];

const panel = "rounded-[18px] border border-white/90 bg-white/75";

export function DashboardPreview() {
  const ref = useRef<HTMLDivElement>(null);
  const play = useInView(ref, { once: true, margin: "0px 0px -15% 0px" });

  // Keep the widgets alive after the first reveal: the schedule moves through the week and the
  // copilot field cycles through example questions.
  const [dayIdx, setDayIdx] = useState(0);
  const [prompt, setPrompt] = useState(0);
  useEffect(() => {
    if (!play) return;
    const a = window.setInterval(() => setDayIdx((i) => (i + 1) % DAY_CYCLE.length), 3200);
    const b = window.setInterval(() => setPrompt((i) => (i + 1) % PROMPTS.length), 2600);
    return () => {
      window.clearInterval(a);
      window.clearInterval(b);
    };
  }, [play]);
  const day = DAY_CYCLE[dayIdx]!;

  return (
    <div
      ref={ref}
      role="img"
      aria-label="Kiviro dashboard: open roles, new applicants and reports awaiting review, today's interview schedule, candidates per role and stage, and a hiring-ratio gauge."
      className="overflow-hidden rounded-[26px] border border-white/90 bg-[#f4f4f1] text-left"
    >
      {/* Top bar, as in the app */}
      <div className="flex items-center gap-3 border-b border-black/[0.05] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2 text-[13px] font-semibold tracking-[-0.03em]">
          <LogoMark className="h-5 w-5" /> Kiviro
        </div>
        <div className="mx-auto hidden items-center gap-1.5 md:flex">
          {NAV.map((ic, i) =>
            i === 0 ? (
              <span
                key={ic}
                className="flex h-8 items-center gap-1.5 rounded-full border border-white bg-white px-3 text-[11.5px] font-medium"
              >
                <Icon name={ic} className="h-3.5 w-3.5" /> Dashboard
              </span>
            ) : (
              <span
                key={ic}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/80 bg-white/55 text-muted"
              >
                <Icon name={ic} className="h-3.5 w-3.5" />
              </span>
            ),
          )}
        </div>
        <div className="ml-auto flex items-center gap-2 md:ml-0">
          <span className="hidden items-center gap-1.5 lg:flex">
            <span className="text-[20px] leading-none font-light tracking-[-0.04em]">18</span>
            <span className="text-[9px] leading-tight text-muted">
              Wed,
              <br />
              November
            </span>
          </span>
          <span className="hidden h-8 items-center gap-1.5 rounded-full bg-ink pr-1.5 pl-3 text-[11px] font-medium text-white sm:flex">
            Schedule interview
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white/20">
              <Icon name="plus" className="h-3 w-3" />
            </span>
          </span>
          <span className="relative flex h-8 w-8 items-center justify-center rounded-full border border-white bg-white/80">
            <Icon name="bell" className="h-3.5 w-3.5" />
            <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-aurora-magenta" />
          </span>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[linear-gradient(135deg,#d7f5e6,#a8e6c8)] text-[10px] font-semibold text-[#155c3a]">
            PN
          </span>
        </div>
      </div>

      <div className="grid gap-3 p-3 sm:p-4 md:grid-cols-[minmax(0,210px)_minmax(0,1fr)] lg:grid-cols-[minmax(0,240px)_minmax(0,1fr)]">
        {/* Rail: Ask Copilot + Schedule */}
        <div className="hidden gap-3 md:grid md:content-start">
          <div className={cx(panel, "relative isolate overflow-hidden p-3.5")}>
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
              <div className="animate-aurora-drift absolute top-[22%] -left-[25%] h-[75%] w-[110%] rounded-full bg-[radial-gradient(closest-side,rgb(255_214_110/0.7),rgb(255_143_214/0.4)_55%,transparent)] blur-2xl" />
              <div className="animate-aurora-drift-slow absolute top-0 -right-[35%] h-[70%] w-[80%] rounded-full bg-[radial-gradient(closest-side,rgb(154_134_255/0.45),transparent)] blur-2xl" />
            </div>
            <div className="flex items-center gap-2">
              <span className="bg-aurora flex h-7 w-7 items-center justify-center rounded-full text-white">
                <Icon name="spark" className="h-3.5 w-3.5" />
              </span>
              <span className="text-[11.5px] font-medium">Ask Copilot</span>
            </div>
            <p className="mt-8 text-[15px] leading-[1.3] font-light tracking-[-0.02em]">
              Ready to prepare your next <span className="font-medium">interview</span>?
            </p>
            <div className="mt-3 flex flex-wrap gap-1">
              {["Find gaps", "My pipeline"].map((c) => (
                <span
                  key={c}
                  className="rounded-full border border-white bg-white/60 px-2 py-1 text-[9.5px] text-muted"
                >
                  {c}
                </span>
              ))}
            </div>
            <div className="mt-3 flex items-center gap-1.5">
              <span className="flex h-8 min-w-0 flex-1 items-center gap-1.5 overflow-hidden rounded-full bg-white/90 px-3 text-[10px]">
                <Icon name="plus" className="h-3 w-3 shrink-0" />
                <AnimatePresence mode="wait">
                  <motion.span
                    key={prompt}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.35, ease: EASE_OUT }}
                    className="truncate text-muted"
                  >
                    {PROMPTS[prompt]}
                  </motion.span>
                </AnimatePresence>
              </span>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
                <Icon name="arrowRight" className="h-3.5 w-3.5" />
              </span>
            </div>
          </div>

          <div className={cx(panel, "p-3.5")}>
            <p className="text-[12px] font-medium">Schedule</p>
            <div className="mt-3 grid grid-cols-6 text-center">
              {DAYS.map((d, i) => (
                <span
                  key={d.d}
                  className={cx(
                    "relative mx-auto flex w-full max-w-[32px] flex-col items-center gap-0.5 rounded-full py-1.5 text-[8.5px]",
                    i === day ? "text-white" : "text-subtle",
                  )}
                >
                  {i === day ? (
                    <motion.span
                      layoutId="preview-day"
                      className="absolute inset-0 rounded-full bg-ink"
                      transition={{ type: "spring", stiffness: 380, damping: 32 }}
                    />
                  ) : null}
                  <span className="relative">{d.w}</span>
                  <span
                    className={cx("relative text-[12px] tabular-nums", i !== day && "text-ink")}
                  >
                    {d.d}
                  </span>
                </span>
              ))}
            </div>
            <ul className="mt-2.5 min-h-[86px]">
              <AnimatePresence mode="popLayout" initial={false}>
                {(AGENDA[day] ?? []).map((a, i) => (
                  <motion.li
                    key={`${day}-${a.t}`}
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.35, ease: EASE_OUT, delay: i * 0.07 }}
                    className="flex items-center gap-2.5 py-1.5 text-[10px]"
                  >
                    <span className="w-8 shrink-0 text-muted tabular-nums">{a.t}</span>
                    <span className="h-3.5 w-px bg-line" />
                    <span className="truncate">{a.title}</span>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          </div>
        </div>

        {/* Main */}
        <div className="grid min-w-0 content-start gap-3">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-1 pt-1">
            <div>
              <p className="text-[20px] leading-tight tracking-[-0.03em] sm:text-[24px]">
                Hi, Priya!
              </p>
              <p className="mt-0.5 text-[10.5px] text-muted">
                Let&apos;s make hiring fair and fast today.
              </p>
            </div>
            <div className="flex gap-5 sm:gap-8">
              {[
                { v: 5, label: "Open roles", icon: "roles" as const, pad: true },
                { v: 98, label: "New applicants", icon: "candidates" as const },
                { v: 3, label: "Awaiting review", icon: "eye" as const, pad: true },
              ].map((s, i) => (
                <div key={s.label}>
                  <p className="text-[26px] leading-none font-light tracking-[-0.045em] tabular-nums sm:text-[32px]">
                    {s.pad ? (
                      <>
                        0<CountUp to={s.v} duration={1.4} delay={0.2 + i * 0.1} />
                      </>
                    ) : (
                      <CountUp to={s.v} duration={1.6} delay={0.2 + i * 0.1} />
                    )}
                  </p>
                  <p className="mt-1 flex items-center gap-1 text-[9px] whitespace-nowrap text-subtle">
                    <Icon name={s.icon} className="h-2.5 w-2.5" />
                    {s.label}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Hiring stages */}
          <div className={cx(panel, "p-3.5")}>
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[12px] font-medium">Hiring stages</p>
                <p className="text-[9.5px] text-subtle">Candidates per role and stage</p>
              </div>
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-line/70 bg-white">
                <Icon name="arrowUpRight" className="h-3 w-3" />
              </span>
            </div>
            <div className="mt-3 rounded-[14px] bg-white/70 p-2">
              <div className="grid grid-cols-[1.6fr_repeat(3,1fr)] px-2 pb-1.5 text-[9px] text-subtle sm:grid-cols-[1.6fr_repeat(5,1fr)]">
                <span>Role</span>
                {STAGE_COLS.map((c, i) => (
                  <span key={c} className={cx(i > 2 && "hidden sm:block")}>
                    {c}
                  </span>
                ))}
              </div>
              {ROLES.map((r, ri) => (
                <div
                  key={r.title}
                  className="grid grid-cols-[1.6fr_repeat(3,1fr)] items-center rounded-xl px-2 py-1.5 sm:grid-cols-[1.6fr_repeat(5,1fr)]"
                >
                  <div className="min-w-0 pr-2">
                    <p className="truncate text-[10.5px] font-medium">{r.title}</p>
                    <p className="truncate text-[8.5px] text-subtle">{r.meta}</p>
                  </div>
                  {r.cells.map((n, ci) => (
                    <motion.span
                      key={ci}
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={play ? { opacity: 1, scale: 1 } : {}}
                      transition={{
                        duration: 0.4,
                        ease: EASE_OUT,
                        delay: 0.35 + ri * 0.08 + ci * 0.05,
                      }}
                      className={cx(
                        "flex h-6 w-[52px] items-center justify-between rounded-full pr-1 pl-2 text-[9.5px] tabular-nums",
                        n ? "border border-line/60 bg-white" : "bg-ink/[0.035] text-transparent",
                        ci > 2 && "hidden sm:flex",
                      )}
                    >
                      {n ? (
                        <>
                          {String(n).padStart(2, "0")}
                          <Icon name="chevronDown" className="h-2.5 w-2.5 -rotate-90 text-subtle" />
                        </>
                      ) : (
                        "·"
                      )}
                    </motion.span>
                  ))}
                </div>
              ))}
            </div>
          </div>

          {/* Bottom row */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className={cx(panel, "p-3.5")}>
              <p className="text-[12px] font-medium">Pipeline</p>
              <div className="mt-3 flex gap-1">
                {PIPELINE.map((p, i) => (
                  <motion.span
                    key={p.label}
                    className={cx("block h-2 origin-left rounded-full", p.tone)}
                    style={{ flexGrow: p.value }}
                    initial={{ scaleX: 0 }}
                    animate={play ? { scaleX: 1 } : {}}
                    transition={{ duration: 0.9, ease: EASE_OUT, delay: 0.5 + i * 0.12 }}
                  />
                ))}
              </div>
              <ul className="mt-3 space-y-1.5">
                {PIPELINE.map((p) => (
                  <li key={p.label} className="flex items-center gap-1.5 text-[9.5px]">
                    <span className={cx("h-1.5 w-4 rounded-full", p.tone)} />
                    <span className="flex-1">{p.label}</span>
                    <span className="text-muted tabular-nums">{p.value}%</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className={cx(panel, "p-3.5")}>
              <p className="text-[12px] font-medium">Needs your attention</p>
              <ul className="mt-2.5 space-y-2">
                {TODO.map((t, i) => (
                  <motion.li
                    key={t.what}
                    initial={{ opacity: 0, y: 6 }}
                    animate={play ? { opacity: 1, y: 0 } : {}}
                    transition={{ duration: 0.45, ease: EASE_OUT, delay: 0.7 + i * 0.12 }}
                    className="flex items-center gap-2"
                  >
                    <span
                      className={cx(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[8px] font-semibold",
                        AVATAR_TONES[i],
                      )}
                    >
                      {t.who}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[9.5px] font-medium">{t.what}</span>
                      <span className="block truncate text-[8.5px] text-subtle">{t.meta}</span>
                    </span>
                  </motion.li>
                ))}
              </ul>
            </div>

            <div className={cx(panel, "p-3.5")}>
              <p className="text-[12px] font-medium">Hiring ratio</p>
              <div className="relative mx-auto mt-2 max-w-[150px]">
                <svg viewBox="0 0 208 112" className="w-full overflow-visible">
                  <path
                    d="M 16 104 A 88 88 0 0 1 192 104"
                    fill="none"
                    stroke="#e4e4df"
                    strokeWidth="6"
                    strokeLinecap="round"
                  />
                  <motion.path
                    d="M 16 104 A 88 88 0 0 1 192 104"
                    fill="none"
                    stroke="#0d0d10"
                    strokeWidth="15"
                    strokeLinecap="round"
                    initial={{ pathLength: 0, opacity: 0 }}
                    animate={play ? { pathLength: 0.67, opacity: 1 } : {}}
                    transition={{ duration: 1.6, ease: EASE_OUT, delay: 0.6 }}
                  />
                </svg>
                <div className="absolute inset-x-0 bottom-0 text-center">
                  <p className="text-[22px] leading-none font-light tracking-[-0.04em]">
                    <CountUp to={67} duration={1.6} delay={0.6} />
                  </p>
                  <p className="mt-0.5 text-[8.5px] text-subtle">Total hired</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

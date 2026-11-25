"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../../icons";
import { LogoMark } from "../../logo";
import { EASE_OUT } from "../../motion/reveal";
import { cx } from "../../ui";
import { Avatar, Bar, Chip, Frame, rowIn, Stat, Tabs } from "./kit";

/**
 * A product dashboard for each audience (designs/: TalentsPro-style shell — icon-pill nav,
 * date, primary action, avatar; a side column and a main area). Fictional data, animated:
 * count-ups, bars, cycling tabs and highlights.
 */
export function SolutionDashboard({ slug }: { slug: string }) {
  const body: Record<string, ReactNode> = {
    agencies: <AgencyBoard />,
    "hr-teams": <HrBoard />,
    "hiring-managers": <ManagerBoard />,
    interviewers: <InterviewerBoard />,
  };
  const action: Record<string, string> = {
    agencies: "New role",
    "hr-teams": "Invite team",
    "hiring-managers": "Review",
    interviewers: "Start session",
  };
  return (
    <div
      aria-hidden="true"
      className="overflow-hidden rounded-[26px] border border-white/90 bg-[linear-gradient(160deg,#fbfaf7,#f4f2ee)] text-left"
    >
      <Shell action={action[slug] ?? "New"} activeIcon={slug === "interviewers" ? 3 : 0} />
      <div className="p-4 sm:p-5">{body[slug]}</div>
    </div>
  );
}

const NAV_LABELS = ["Dashboard", "Candidates", "Roles", "Interviews", "Reports"];

function Shell({ action, activeIcon }: { action: string; activeIcon: number }) {
  const icons: IconName[] = ["home", "candidates", "roles", "interviews", "reports"];
  return (
    <div className="flex items-center justify-between gap-4 border-b border-black/[0.04] px-5 py-3.5">
      <div className="flex items-center gap-2 text-[13px] font-semibold tracking-tight">
        <LogoMark className="h-5 w-5" />
        <span className="hidden sm:inline">Kiviro</span>
      </div>
      <div className="hidden items-center gap-1.5 md:flex">
        {icons.map((ic, i) =>
          i === activeIcon ? (
            <span
              key={ic}
              className="flex h-8 items-center gap-1.5 rounded-full border border-white bg-white px-3 text-[11.5px] font-medium text-ink"
            >
              <Icon name={ic} className="h-3.5 w-3.5" /> {NAV_LABELS[i]}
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
      <div className="flex items-center gap-2.5">
        <span className="hidden items-baseline gap-1 lg:flex">
          <span className="text-[22px] font-light tracking-tight">19</span>
          <span className="text-[9.5px] leading-tight text-subtle">
            Thu,
            <br />
            November
          </span>
        </span>
        <span className="flex items-center gap-1 rounded-full bg-ink px-3 py-1.5 text-[11px] font-medium text-white">
          {action} <Icon name="plus" className="h-3 w-3" strokeWidth={2.2} />
        </span>
        <Avatar name="Alex Lee" size={28} tone={0} />
      </div>
    </div>
  );
}

function Greeting({ title, sub, stats }: { title: string; sub: string; stats: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 px-1 pt-1 pb-4">
      <div>
        <p className="text-[22px] font-normal tracking-[-0.03em] text-ink">{title}</p>
        <p className="mt-0.5 text-[12px] text-muted">{sub}</p>
      </div>
      <div className="flex gap-7">{stats}</div>
    </div>
  );
}

/* Agencies ---------------------------------------------------------------------------------- */

const CLIENTS = [
  {
    name: "Halcyon Bank",
    roles: [
      { r: "Senior Backend Engineer", c: 34, s: 62, st: ["green", "Shortlist sent"] },
      { r: "Risk Analyst", c: 21, s: 40, st: ["amber", "Interviewing"] },
    ],
  },
  {
    name: "Brightline Retail",
    roles: [
      { r: "Store Operations Lead", c: 48, s: 75, st: ["green", "Shortlist sent"] },
      { r: "Product Designer", c: 19, s: 28, st: ["violet", "Briefing"] },
    ],
  },
  {
    name: "Meridian Health",
    roles: [
      { r: "Data Engineer", c: 27, s: 55, st: ["amber", "Interviewing"] },
      { r: "Clinical Lead", c: 12, s: 18, st: ["violet", "Briefing"] },
    ],
  },
] as const;

function AgencyBoard() {
  const [client, setClient] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setClient((c) => (c + 1) % CLIENTS.length), 2800);
    return () => window.clearInterval(t);
  }, []);
  const c = CLIENTS[client]!;
  return (
    <>
      <Greeting
        title="Good morning, Priya"
        sub="3 clients are waiting on shortlists this week."
        stats={
          <>
            <Stat value={12} label="Open roles" icon="roles" />
            <Stat value={48} label="In interview" icon="candidates" delay={0.1} />
            <Stat value={9} label="Reports sent" icon="reports" delay={0.2} />
          </>
        }
      />
      <div className="grid gap-3 lg:grid-cols-[1fr_230px]">
        <div className="rounded-[20px] bg-white/85 p-4">
          <Tabs items={CLIENTS.map((x) => x.name)} active={client} />
          <div className="mt-3 grid grid-cols-[1.6fr_0.6fr_1fr_0.9fr] gap-2 px-2 text-[10.5px] text-subtle">
            <span>Role</span>
            <span>Candidates</span>
            <span>Shortlist</span>
            <span>Status</span>
          </div>
          <AnimatePresence mode="wait">
            <motion.ul
              key={c.name}
              initial={{ opacity: 0, x: 14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -14 }}
              transition={{ duration: 0.35, ease: EASE_OUT }}
              className="mt-1 divide-y divide-line"
            >
              {c.roles.map((r) => (
                <li
                  key={r.r}
                  className="grid grid-cols-[1.6fr_0.6fr_1fr_0.9fr] items-center gap-2 px-2 py-3 text-[12px]"
                >
                  <span className="font-medium">{r.r}</span>
                  <span className="text-muted">{r.c}</span>
                  <span className="pr-3">
                    <motion.span className="block h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
                      <motion.span
                        className="block h-full rounded-full bg-ink"
                        initial={{ width: 0 }}
                        animate={{ width: `${r.s}%` }}
                        transition={{ duration: 0.9, ease: EASE_OUT, delay: 0.15 }}
                      />
                    </motion.span>
                  </span>
                  <Chip tone={r.st[0]}>{r.st[1]}</Chip>
                </li>
              ))}
            </motion.ul>
          </AnimatePresence>
        </div>
        <Frame title="Reports to clients" subtitle="This week" className="lg:block">
          {[
            ["Halcyon Bank", "Sent"],
            ["Brightline Retail", "Sent"],
            ["Meridian Health", "Draft"],
          ].map(([n, st], i) => (
            <motion.div key={n} {...rowIn(i)} className="flex items-center gap-2.5 py-1.5">
              <Avatar name={n!} size={26} tone={i + 1} />
              <span className="flex-1 truncate text-[12px]">{n}</span>
              <Chip tone={st === "Sent" ? "green" : "grey"}>{st}</Chip>
            </motion.div>
          ))}
        </Frame>
      </div>
    </>
  );
}

/* HR teams ------------------------------------------------------------------------------------ */

function HrBoard() {
  const depts = [
    ["Engineering", 92],
    ["Sales", 78],
    ["Support", 85],
    ["Finance", 64],
  ] as const;
  return (
    <>
      <Greeting
        title="Hiring across Northwind"
        sub="Every team is interviewing on the same rubric."
        stats={
          <>
            <Stat value={23} label="Open roles" icon="roles" />
            <Stat value={6} label="Departments" icon="team" delay={0.1} />
            <Stat value={94} suffix="%" label="Structured" icon="check" delay={0.2} />
          </>
        }
      />
      <div className="grid gap-3 lg:grid-cols-[1fr_1fr_220px]">
        <Frame title="Structured interviews" subtitle="By department">
          {depts.map(([d, v], i) => (
            <motion.div key={d} {...rowIn(i)} className="py-1.5">
              <div className="mb-1 flex justify-between text-[11.5px]">
                <span>{d}</span>
                <span className="text-subtle">{v}%</span>
              </div>
              <Bar value={v} tone={i === 0 ? "aurora" : "ink"} delay={0.2 + i * 0.1} />
            </motion.div>
          ))}
        </Frame>
        <Frame title="Time to hire" subtitle="Days, last 6 months">
          <svg viewBox="0 0 220 110" className="h-[120px] w-full">
            <defs>
              <linearGradient id="tth" x1="0" x2="1">
                <stop offset="0" stopColor="#ffb547" />
                <stop offset="0.5" stopColor="#ff5fae" />
                <stop offset="1" stopColor="#6a4cf6" />
              </linearGradient>
            </defs>
            {[20, 50, 80].map((y) => (
              <line key={y} x1="0" x2="220" y1={y} y2={y} stroke="#e6e6e2" strokeDasharray="3 4" />
            ))}
            <motion.path
              d="M 5 30 C 40 34, 60 52, 90 50 S 140 70, 170 76 S 205 88, 215 86"
              fill="none"
              stroke="url(#tth)"
              strokeWidth="3"
              strokeLinecap="round"
              initial={{ pathLength: 0 }}
              whileInView={{ pathLength: 1 }}
              viewport={{ once: true }}
              transition={{ duration: 1.8, ease: EASE_OUT, delay: 0.3 }}
            />
            <motion.circle
              cx="215"
              cy="86"
              r="4.5"
              fill="#6a4cf6"
              initial={{ scale: 0 }}
              whileInView={{ scale: 1 }}
              viewport={{ once: true }}
              transition={{ delay: 2, type: "spring", stiffness: 300 }}
            />
          </svg>
          <p className="text-[11.5px] text-muted">
            <span className="font-medium text-success">−9 days</span> since structured interviews
          </p>
        </Frame>
        <Frame title="This week" action="calendar">
          <div className="grid grid-cols-5 gap-1 text-center">
            {["M", "T", "W", "T", "F"].map((d, i) => (
              <span
                key={i}
                className={cx(
                  "rounded-full py-1.5 text-[10.5px]",
                  i === 3 ? "bg-ink text-white" : "text-subtle",
                )}
              >
                {d}
                <span className="block text-[13px] font-medium">{16 + i}</span>
              </span>
            ))}
          </div>
          <div className="mt-3 text-center">
            <Gauge value={0.72} />
            <p className="-mt-6 text-[22px] font-light tracking-tight">31</p>
            <p className="text-[10.5px] text-subtle">Interviews</p>
          </div>
        </Frame>
      </div>
    </>
  );
}

function Gauge({ value }: { value: number }) {
  return (
    <svg viewBox="0 0 120 66" className="mx-auto h-[66px] w-[120px]">
      <path
        d="M 10 60 A 50 50 0 0 1 110 60"
        fill="none"
        stroke="#ececea"
        strokeWidth="9"
        strokeLinecap="round"
      />
      <motion.path
        d="M 10 60 A 50 50 0 0 1 110 60"
        fill="none"
        stroke="#ff7a3d"
        strokeWidth="9"
        strokeLinecap="round"
        initial={{ pathLength: 0 }}
        whileInView={{ pathLength: value }}
        viewport={{ once: true }}
        transition={{ duration: 1.6, ease: EASE_OUT, delay: 0.3 }}
      />
    </svg>
  );
}

/* Hiring managers ---------------------------------------------------------------------------- */

const QUEUE = [
  {
    n: "Maya Rahman",
    r: "Senior Backend Engineer",
    cov: 92,
    tone: "green" as const,
    stage: "Report ready",
  },
  {
    n: "Liam Carter",
    r: "Senior Backend Engineer",
    cov: 64,
    tone: "amber" as const,
    stage: "Report ready",
  },
  { n: "Sofia Bennett", r: "Product Designer", cov: 88, tone: "green" as const, stage: "Debrief" },
  { n: "Ethan Hayes", r: "Product Designer", cov: 41, tone: "red" as const, stage: "Follow-up" },
];

function ManagerBoard() {
  const [focus, setFocus] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setFocus((f) => (f + 1) % QUEUE.length), 2200);
    return () => window.clearInterval(t);
  }, []);
  return (
    <>
      <Greeting
        title="Decisions waiting"
        sub="Evidence for every candidate, on the same rubric."
        stats={
          <>
            <Stat value={4} label="Awaiting you" icon="clock" />
            <Stat value={11} label="Reports approved" icon="reports" delay={0.1} />
            <Stat value={2} label="Offers out" icon="check" delay={0.2} />
          </>
        }
      />
      <div className="grid gap-3 lg:grid-cols-[1fr_230px]">
        <div className="rounded-[20px] bg-white/85 p-4">
          <Tabs items={["All", "Report ready", "Debrief", "Follow-up"]} />
          <div className="mt-3 grid grid-cols-[1.5fr_1.3fr_0.8fr_0.7fr] gap-2 px-2 text-[10.5px] text-subtle">
            <span>Name</span>
            <span>Role</span>
            <span>Evidence</span>
            <span />
          </div>
          <ul className="mt-1">
            {QUEUE.map((q, i) => (
              <motion.li
                key={q.n}
                {...rowIn(i)}
                className="relative grid grid-cols-[1.5fr_1.3fr_0.8fr_0.7fr] items-center gap-2 rounded-[14px] px-2 py-2.5 text-[12px]"
              >
                {focus === i ? (
                  <motion.span
                    layoutId="mgr-focus"
                    className="absolute inset-0 rounded-[14px] bg-[#f3f0ff]"
                    transition={{ type: "spring", stiffness: 300, damping: 30 }}
                  />
                ) : null}
                <span className="relative flex items-center gap-2 font-medium">
                  <Avatar name={q.n} size={26} />
                  {q.n}
                </span>
                <span className="relative truncate text-muted">{q.r}</span>
                <span className="relative">
                  <Chip tone={q.tone}>{q.cov}%</Chip>
                </span>
                <span className="relative justify-self-end rounded-full border border-line bg-white px-2.5 py-1 text-[10.5px] font-medium">
                  Review
                </span>
              </motion.li>
            ))}
          </ul>
        </div>
        <Frame title="Compare" subtitle="Senior Backend Engineer">
          {[
            ["Maya R.", [3, 3, 3]],
            ["Liam C.", [3, 2, 0]],
          ].map(([n, lv], i) => (
            <motion.div key={n as string} {...rowIn(i)} className="mb-3">
              <p className="text-[12px] font-medium">{n as string}</p>
              <div className="mt-1.5 grid grid-cols-3 gap-1">
                {(lv as number[]).map((l, j) =>
                  l ? (
                    <span key={j} className="flex gap-0.5">
                      {[1, 2, 3, 4].map((d) => (
                        <motion.span
                          key={d}
                          className="h-1.5 flex-1 rounded-full"
                          initial={{ backgroundColor: "rgba(13,13,16,0.08)" }}
                          whileInView={{
                            backgroundColor: d <= l ? "#0d0d10" : "rgba(13,13,16,0.08)",
                          }}
                          viewport={{ once: true }}
                          transition={{ delay: 0.4 + j * 0.15 + d * 0.06 }}
                        />
                      ))}
                    </span>
                  ) : (
                    <span key={j} className="text-[9.5px] text-warning">
                      n/a
                    </span>
                  ),
                )}
              </div>
            </motion.div>
          ))}
          <p className="text-[10.5px] text-subtle">System design · Ownership · Testing</p>
        </Frame>
      </div>
    </>
  );
}

/* Interviewers ------------------------------------------------------------------------------- */

function InterviewerBoard() {
  const schedule = [
    { t: "09:30", n: "Interview with Maya Rahman", tone: "green" as const, s: "Prep ready" },
    { t: "11:00", n: "Interview with Liam Carter", tone: "green" as const, s: "Prep ready" },
    { t: "14:30", n: "Debrief · Product Designer", tone: "grey" as const, s: "Panel" },
  ];
  return (
    <>
      <Greeting
        title="Hi, Alex"
        sub="You have 3 interviews today. Your prep is ready."
        stats={
          <>
            <Stat value={3} label="Today" icon="calendar" />
            <Stat value={2} label="To confirm" icon="scale" delay={0.1} />
            <Stat value={100} suffix="%" label="Prep ready" icon="check" delay={0.2} />
          </>
        }
      />
      <div className="grid gap-3 lg:grid-cols-[240px_1fr]">
        <Frame title="Schedule" action="arrowUpRight">
          <div className="grid grid-cols-6 gap-1 text-center">
            {["M", "T", "W", "T", "F", "S"].map((d, i) => (
              <span
                key={i}
                className={cx(
                  "rounded-full py-1.5 text-[10px]",
                  i === 3 ? "bg-ink text-white" : "text-subtle",
                )}
              >
                {d}
                <span className="block text-[12.5px] font-medium">{16 + i}</span>
              </span>
            ))}
          </div>
          <ul className="mt-3 space-y-1.5">
            {schedule.map((s, i) => (
              <motion.li key={s.t} {...rowIn(i)} className="rounded-[14px] bg-white/90 px-3 py-2">
                <div className="flex items-center justify-between text-[10.5px] text-subtle">
                  <span className="font-medium text-ink">{s.t}</span>
                  <Chip tone={s.tone}>{s.s}</Chip>
                </div>
                <p className="mt-1 truncate text-[11.5px]">{s.n}</p>
              </motion.li>
            ))}
          </ul>
        </Frame>
        <div className="grid gap-3">
          <div className="relative overflow-hidden rounded-[20px] bg-[radial-gradient(70%_90%_at_100%_0%,rgb(255_190_120/0.55),transparent_60%),radial-gradient(60%_80%_at_0%_100%,rgb(178_140_255/0.45),transparent_60%),#ffffff] p-5">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <Avatar name="Maya Rahman" size={40} tone={1} />
                <div>
                  <p className="text-[14px] font-medium">Maya Rahman</p>
                  <p className="text-[11px] text-muted">Senior Backend Engineer · 09:30</p>
                </div>
              </div>
              <Chip tone="violet">Next</Chip>
            </div>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {["System design", "Ownership", "Testing", "Collaboration"].map((c) => (
                <span key={c} className="rounded-full bg-white/80 px-2.5 py-1 text-[11px]">
                  {c}
                </span>
              ))}
            </div>
            <motion.span
              animate={{ scale: [1, 1.04, 1] }}
              transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-[12px] font-medium text-white"
            >
              <span className="h-2 w-2 rounded-full bg-danger" /> Start live session
            </motion.span>
          </div>
          <Frame title="Ratings to confirm" subtitle="From yesterday">
            {[
              ["Liam Carter", "System design · Level 3"],
              ["Sofia Bennett", "Ownership · Level 2"],
            ].map(([n, r], i) => (
              <motion.div key={n} {...rowIn(i)} className="flex items-center gap-2.5 py-1.5">
                <Avatar name={n!} size={26} />
                <span className="flex-1">
                  <span className="block text-[12px] font-medium">{n}</span>
                  <span className="block text-[10.5px] text-subtle">{r}</span>
                </span>
                <span className="rounded-full bg-ink px-2.5 py-1 text-[10.5px] font-medium text-white">
                  Confirm
                </span>
              </motion.div>
            ))}
          </Frame>
        </div>
      </div>
    </>
  );
}

/** Tabbed showcase of every audience's dashboard (Solutions overview). */
export function DashboardShowcase({
  items,
}: {
  items: { slug: string; audience: string; icon: IconName }[];
}) {
  const [active, setActive] = useState(0);
  const current = items[active]!;
  return (
    <div>
      <div className="flex flex-wrap justify-center gap-2" role="tablist" aria-label="Dashboards">
        {items.map((it, i) => (
          <button
            key={it.slug}
            type="button"
            role="tab"
            aria-selected={i === active}
            onClick={() => setActive(i)}
            className={cx(
              "relative flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-medium transition-colors",
              i === active
                ? "text-white"
                : "border border-line bg-surface-raised text-muted hover:text-ink",
            )}
          >
            {i === active ? (
              <motion.span
                layoutId="showcase-tab"
                className="absolute inset-0 rounded-full bg-ink"
                transition={{ type: "spring", stiffness: 320, damping: 30 }}
              />
            ) : null}
            <span className="relative flex items-center gap-2">
              <Icon name={it.icon} className="h-4 w-4" />
              {it.audience}
            </span>
          </button>
        ))}
      </div>
      <div className="relative mt-8 rounded-[30px] border border-white/80 bg-white/40 p-2 backdrop-blur-xl sm:p-3">
        <AnimatePresence mode="wait">
          <motion.div
            key={current.slug}
            initial={{ opacity: 0, y: 18, filter: "blur(8px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -12, filter: "blur(6px)" }}
            transition={{ duration: 0.45, ease: EASE_OUT }}
          >
            <SolutionDashboard slug={current.slug} />
          </motion.div>
        </AnimatePresence>
      </div>
      <p className="mt-5 text-center">
        <a
          href={`/solutions/${current.slug}`}
          className="inline-flex items-center gap-1.5 text-[14px] font-medium text-ink"
        >
          Explore {current.audience.toLowerCase()} <Icon name="arrowRight" className="h-4 w-4" />
        </a>
      </p>
    </div>
  );
}

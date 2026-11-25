"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RECENT_CHATS } from "@/lib/demo/app-data";
import { Icon, type IconName } from "../icons";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";

type Msg = { from: "you" | "copilot"; text: string; cites?: string[] };

/**
 * Sample answers for the suggested prompts. The assistant is a preview, not connected to the
 * workspace's data, and says so on screen (engineering review 09.3: no made-up citations).
 */
const CANNED: Record<string, Msg> = {
  "Which competencies are least covered this week?": {
    from: "copilot",
    text: "Testing and Statistics are the least covered: 3 of this week's 6 interviews ended with them not assessed. I can add a question for each to the next briefings.",
  },
  "Summarise my pipeline by stage": {
    from: "copilot",
    text: "12 candidates across 7 roles: 2 new, 2 in screening, 4 interviewing, 2 in assessment, 1 offer and 1 hire. Backend Engineer has the most activity this week.",
  },
  "What is slowing down hiring this month?": {
    from: "copilot",
    text: "Reports wait longest: two are still drafts after 2+ days. Approving them would move Daniel Reyes and Priya Nair to the next stage sooner.",
  },
};

const CARDS: { icon: IconName; title: string; body: string; prompt: string }[] = [
  {
    icon: "search",
    title: "Interview prep",
    body: "Gaps between a CV and the role, claims to verify and a question plan.",
    prompt: "Which competencies are least covered this week?",
  },
  {
    icon: "roles",
    title: "My pipeline",
    body: "Where every candidate is, who owns the next step and what waits on you.",
    prompt: "Summarise my pipeline by stage",
  },
  {
    icon: "reports",
    title: "Hiring insights",
    body: "Time to hire, coverage and review speed across roles and interviewers.",
    prompt: "What is slowing down hiring this month?",
  },
];

export function Assistant({ base, initial }: { base: string; initial?: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [typing, setTyping] = useState(false);
  const [q, setQ] = useState("");
  const [history, setHistory] = useState(false);
  const [mounted, setMounted] = useState(false);
  const started = useRef(false);
  useEffect(() => setMounted(true), []);

  const ask = (text: string) => {
    setMsgs((m) => [...m, { from: "you", text }]);
    setTyping(true);
    window.setTimeout(() => {
      setTyping(false);
      setMsgs((m) => [
        ...m,
        CANNED[text] ?? {
          from: "copilot",
          text: "This assistant is a preview: it shows sample answers and isn't connected to your workspace yet. For real answers, use the live copilot in an interview or a practice session.",
        },
      ]);
    }, 1100);
  };

  useEffect(() => {
    if (initial && !started.current) {
      started.current = true;
      ask(initial);
    }
  }, [initial]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:min-h-[calc(100dvh-120px)] lg:grid-cols-[280px_minmax(0,1fr)]">
      <aside className="hidden flex-col rounded-[24px] border border-white/90 bg-white/70 p-4 backdrop-blur-xl lg:flex">
        <div className="flex items-center gap-3 px-1">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-aurora text-white">
            <Icon name="spark" className="h-[18px] w-[18px]" />
          </span>
          <span className="text-[14px] font-medium">Ask Copilot</span>
        </div>
        <button
          type="button"
          onClick={() => setMsgs([])}
          className="mt-6 flex h-10 items-center gap-2 rounded-full px-3 text-[13.5px] hover:bg-white"
        >
          <Icon name="plus" className="h-4 w-4" /> New chat
        </button>
        <p className="mt-5 px-3 text-[11px] text-subtle">Previous chats</p>
        <ul className="mt-2 space-y-0.5">
          {RECENT_CHATS.map((c) => (
            <li key={c}>
              <button
                type="button"
                onClick={() => {
                  setMsgs([]);
                  ask(c);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] text-muted hover:bg-white hover:text-ink"
              >
                <Icon name="interviews" className="h-4 w-4 shrink-0" />
                <span className="truncate">{c}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-auto space-y-0.5 pt-6">
          <Link
            href={`${base}/settings`}
            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-muted hover:bg-white hover:text-ink"
          >
            <Icon name="settings" className="h-4 w-4" /> Settings
          </Link>
          <div className="relative isolate mt-3 overflow-hidden rounded-[20px] bg-accent-soft/70 p-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/70 text-accent">
              <Icon name="desktop" className="h-4 w-4" />
            </span>
            <p className="mt-6 text-[16px] font-medium tracking-[-0.01em]">Live in the interview</p>
            <p className="mt-1 text-[12px] text-muted">
              The desktop copilot suggests the next question as the candidate speaks.
            </p>
          </div>
        </div>
      </aside>

      <section className="relative isolate flex min-h-[calc(100dvh-196px)] flex-col overflow-clip rounded-[24px] border border-white/90 bg-white/55 p-4 backdrop-blur-xl sm:p-6 md:min-h-[560px]">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
          <div className="animate-aurora-drift absolute top-[6%] left-[18%] h-[70%] w-[64%] rounded-full bg-[radial-gradient(closest-side,rgb(255_214_110/0.6),rgb(255_143_214/0.35)_55%,transparent)] blur-3xl" />
          <div className="animate-aurora-drift-slow absolute right-[-10%] bottom-[-20%] h-[60%] w-[60%] rounded-full bg-[radial-gradient(closest-side,rgb(255_143_214/0.35),transparent)] blur-3xl" />
        </div>

        <div className="flex items-center justify-between gap-2 lg:justify-end">
          <button
            type="button"
            onClick={() => setHistory(true)}
            className="flex h-9 items-center gap-2 rounded-full bg-white/80 px-3.5 text-[12.5px] font-medium lg:hidden"
          >
            <Icon name="clock" className="h-4 w-4" /> History
          </button>
          <button
            type="button"
            onClick={() => setMsgs([])}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/80"
          >
            <Icon name="plus" className="h-4 w-4" />
            <span className="sr-only">New chat</span>
          </button>
        </div>

        <div className="flex flex-1 flex-col">
          <AnimatePresence mode="wait">
            {msgs.length === 0 ? (
              <motion.div
                key="empty"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.4, ease: EASE_OUT }}
                className="m-auto w-full max-w-3xl py-6 text-center sm:py-10"
              >
                <p className="mx-auto mb-5 w-fit rounded-full bg-accent-soft px-3 py-1 text-[12px] font-medium text-accent-strong">
                  Preview · sample answers, not your workspace&apos;s data
                </p>
                <h1 className="text-[26px] leading-tight font-light tracking-[-0.03em] sm:text-[40px]">
                  Ready to prepare your next interview
                  <br className="hidden sm:block" /> or{" "}
                  <span className="font-normal">revisit your pipeline?</span>
                </h1>
                <div className="mt-6 grid gap-2.5 text-left sm:mt-10 sm:grid-cols-3 sm:gap-3">
                  {CARDS.map((c, i) => (
                    <motion.button
                      key={c.title}
                      type="button"
                      onClick={() => ask(c.prompt)}
                      initial={{ opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.15 + i * 0.08 }}
                      className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-[20px] border border-white bg-white/75 p-3.5 text-left transition-colors hover:bg-white sm:flex sm:flex-col sm:items-start sm:p-4"
                    >
                      <span className="text-[14px] font-medium">{c.title}</span>
                      <span className="col-start-1 mt-1 text-[12px] leading-relaxed text-muted sm:mt-1.5">
                        {c.body}
                      </span>
                      <span className="col-start-2 row-span-2 row-start-1 flex h-8 w-8 items-center justify-center rounded-full border border-line/70 bg-white text-muted transition-colors group-hover:text-accent sm:mt-4 sm:self-end">
                        <Icon name={c.icon} className="h-4 w-4" />
                      </span>
                    </motion.button>
                  ))}
                </div>
              </motion.div>
            ) : (
              <motion.ol
                key="chat"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="mx-auto w-full max-w-3xl space-y-4 py-6"
              >
                {msgs.map((m, i) => (
                  <motion.li
                    key={i}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4, ease: EASE_OUT }}
                    className={cx("flex", m.from === "you" ? "justify-end" : "justify-start gap-3")}
                  >
                    {m.from === "copilot" ? (
                      <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-aurora text-white">
                        <Icon name="spark" className="h-4 w-4" />
                      </span>
                    ) : null}
                    <div
                      className={cx(
                        "max-w-[80%] rounded-[20px] px-4 py-3 text-[14px] leading-relaxed",
                        m.from === "you" ? "bg-ink text-white" : "bg-white/90 text-ink",
                      )}
                    >
                      {m.text}
                      {m.cites ? (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {m.cites.map((c) => (
                            <span
                              key={c}
                              className="flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-[11px] text-accent-strong"
                            >
                              <Icon name="quote" className="h-3 w-3" /> {c}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </motion.li>
                ))}
                {typing ? (
                  <li className="flex gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-aurora text-white">
                      <Icon name="spark" className="h-4 w-4" />
                    </span>
                    <span className="flex items-center gap-1 rounded-[20px] bg-white/90 px-4 py-3">
                      {[0, 1, 2].map((d) => (
                        <motion.span
                          key={d}
                          className="h-1.5 w-1.5 rounded-full bg-muted"
                          animate={{ opacity: [0.3, 1, 0.3] }}
                          transition={{ duration: 1, repeat: Infinity, delay: d * 0.15 }}
                        />
                      ))}
                    </span>
                  </li>
                ) : null}
              </motion.ol>
            )}
          </AnimatePresence>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!q.trim()) return;
            ask(q.trim());
            setQ("");
          }}
          className="sticky bottom-[calc(max(12px,env(safe-area-inset-bottom))+80px)] mx-auto flex w-full max-w-3xl items-center gap-2 md:static"
        >
          <label className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-full border border-white bg-white/95 px-5">
            <Icon name="plus" className="h-4 w-4 shrink-0" />
            <span className="sr-only">Ask anything</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Ask me anything…"
              className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-subtle sm:text-[14px]"
            />
          </label>
          <button
            type="submit"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent hover:bg-[#e6ddff]"
          >
            <Icon name={q ? "arrowRight" : "mic"} className="h-5 w-5" />
            <span className="sr-only">Send</span>
          </button>
        </form>
      </section>
      {mounted
        ? createPortal(
            <AnimatePresence>
              {history ? (
                <motion.div
                  key="history"
                  className="fixed inset-0 z-50 lg:hidden"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                >
                  <button
                    type="button"
                    aria-label="Close history"
                    onClick={() => setHistory(false)}
                    className="absolute inset-0 bg-ink/25"
                  />
                  <motion.div
                    role="dialog"
                    aria-label="Previous chats"
                    initial={{ y: "100%" }}
                    animate={{ y: 0 }}
                    exit={{ y: "100%" }}
                    transition={{ duration: 0.4, ease: EASE_OUT }}
                    className="absolute inset-x-0 bottom-0 rounded-t-[28px] bg-white p-4 pb-[max(16px,env(safe-area-inset-bottom))]"
                  >
                    <span className="mx-auto mb-4 block h-1 w-10 rounded-full bg-line-strong" />
                    <button
                      type="button"
                      onClick={() => {
                        setMsgs([]);
                        setHistory(false);
                      }}
                      className="flex h-11 w-full items-center gap-2 rounded-full bg-surface px-4 text-[14px] font-medium"
                    >
                      <Icon name="plus" className="h-4 w-4" /> New chat
                    </button>
                    <p className="mt-5 px-2 text-[11px] text-subtle">Previous chats</p>
                    <ul className="mt-1">
                      {RECENT_CHATS.map((c) => (
                        <li key={c}>
                          <button
                            type="button"
                            onClick={() => {
                              setMsgs([]);
                              setHistory(false);
                              ask(c);
                            }}
                            className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left text-[14px] text-muted active:bg-surface"
                          >
                            <Icon name="interviews" className="h-4 w-4 shrink-0" />
                            <span className="truncate">{c}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </motion.div>
                </motion.div>
              ) : null}
            </AnimatePresence>,
            document.body,
          )
        : null}
    </div>
  );
}

"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import { Icon, type IconName } from "../icons";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";

type Msg = {
  from: "you" | "copilot";
  text: string;
  candidates?: { candidateId: string; name: string; note: string }[];
  actions?: MoveAction[];
  failed?: boolean;
};

type MoveAction = {
  kind: "move_stage";
  applicationId: string;
  candidateName: string;
  toStageId: string;
  toStageLabel: string;
  reason: string;
};

type AskResponse =
  | { ok: true; answer: string; candidates: Msg["candidates"]; actions: MoveAction[] }
  | { ok: false; code: string };

type Key = "gaps" | "pipeline" | "insights";

const CARDS: { icon: IconName; key: Key }[] = [
  { icon: "search", key: "gaps" },
  { icon: "roles", key: "pipeline" },
  { icon: "clock", key: "insights" },
];

const RECENT_KEY = "kiviro.assistant.recent";

/**
 * Ask Copilot (ADR-034): answers from the workspace's own data, through the assistant API. Each
 * answer can link the candidates it's about and offer a stage move, which runs only when the
 * person confirms it (the normal move API, with its permission checks). Recent questions are
 * remembered in this browser only.
 */
export function Assistant({
  base,
  workspaceId,
  initial,
}: {
  base: string;
  workspaceId: string;
  initial?: string;
}) {
  const t = useTranslations("assistant");
  const ta = useTranslations("askCopilot");
  const prompt = (k: Key) => ta(`chips.${k}.prompt`);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [typing, setTyping] = useState(false);
  const [q, setQ] = useState("");
  const [history, setHistory] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [done, setDone] = useState<Record<string, string>>({});
  const started = useRef(false);
  const endRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    setMounted(true);
    try {
      setRecent(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as string[]);
    } catch {
      setRecent([]);
    }
  }, []);
  useEffect(() => {
    if (msgs.length) endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [msgs, typing]);

  const remember = (text: string) =>
    setRecent((list) => {
      const next = [text, ...list.filter((x) => x !== text)].slice(0, 8);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        // A private window: nothing to remember.
      }
      return next;
    });

  const ask = async (text: string, from: Msg[] = msgs) => {
    if (typing) return;
    const convo: Msg[] = [...from, { from: "you", text }];
    setMsgs(convo);
    if (!from.length) remember(text);
    setTyping(true);
    const res = await api<AskResponse>(`/workspaces/${workspaceId}/assistant`, {
      method: "POST",
      body: {
        messages: convo
          .filter((m) => !m.failed)
          .slice(-20)
          .map((m) => ({ from: m.from, text: m.text.slice(0, 4_000) })),
      },
    });
    setTyping(false);
    const reply: Msg =
      res.ok && res.data.ok
        ? {
            from: "copilot",
            text: res.data.answer,
            candidates: res.data.candidates,
            actions: res.data.actions,
          }
        : {
            from: "copilot",
            failed: true,
            text: res.ok ? t("failed") : res.error.status === 429 ? t("busy") : res.error.message,
          };
    setMsgs([...convo, reply]);
  };

  const move = async (a: MoveAction) => {
    setDone((d) => ({ ...d, [a.applicationId]: "moving" }));
    const res = await api(`/workspaces/${workspaceId}/applications/${a.applicationId}/stage`, {
      method: "POST",
      body: { toStageId: a.toStageId },
    });
    setDone((d) => ({ ...d, [a.applicationId]: res.ok ? "moved" : res.error.message }));
  };

  useEffect(() => {
    if (initial && !started.current) {
      started.current = true;
      void ask(initial, []);
    }
  }, [initial]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:min-h-[calc(100dvh-120px)] lg:grid-cols-[280px_minmax(0,1fr)]">
      <aside className="hidden flex-col rounded-[24px] border border-white/90 bg-white/70 p-4 backdrop-blur-xl lg:flex">
        <div className="flex items-center gap-3 px-1">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-aurora text-white">
            <Icon name="spark" className="h-[18px] w-[18px]" />
          </span>
          <span className="text-[14px] font-medium">{ta("title")}</span>
        </div>
        <button
          type="button"
          onClick={() => setMsgs([])}
          className="mt-6 flex h-10 items-center gap-2 rounded-full px-3 text-[13.5px] hover:bg-white"
        >
          <Icon name="plus" className="h-4 w-4" /> {t("newChat")}
        </button>
        <p className="mt-5 px-3 text-[11px] text-subtle">{t("previous")}</p>
        <ul className="mt-2 space-y-0.5">
          {recent.map((c) => (
            <li key={c}>
              <button
                type="button"
                onClick={() => void ask(c, [])}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-start text-[13px] text-muted hover:bg-white hover:text-ink"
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
            <Icon name="settings" className="h-4 w-4" /> {t("settings")}
          </Link>
          <div className="relative isolate mt-3 overflow-hidden rounded-[20px] bg-accent-soft/70 p-4">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/70 text-accent">
              <Icon name="desktop" className="h-4 w-4" />
            </span>
            <p className="mt-6 text-[16px] font-medium tracking-[-0.01em]">{t("liveTitle")}</p>
            <p className="mt-1 text-[12px] text-muted">{t("liveBody")}</p>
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
            <Icon name="clock" className="h-4 w-4" /> {t("history")}
          </button>
          <button
            type="button"
            onClick={() => setMsgs([])}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/80"
          >
            <Icon name="plus" className="h-4 w-4" />
            <span className="sr-only">{t("newChat")}</span>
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
                  {t("groundedBadge")}
                </p>
                <h1 className="text-[26px] leading-tight font-light tracking-[-0.03em] sm:text-[40px]">
                  {t.rich("headline", {
                    br: () => <br className="hidden sm:block" />,
                    b: (c) => <span className="font-normal">{c}</span>,
                  })}
                </h1>
                <div className="mt-6 grid gap-2.5 text-start sm:mt-10 sm:grid-cols-3 sm:gap-3">
                  {CARDS.map((c, i) => (
                    <motion.button
                      key={c.key}
                      type="button"
                      onClick={() => void ask(prompt(c.key), [])}
                      initial={{ opacity: 0, y: 14 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.5, ease: EASE_OUT, delay: 0.15 + i * 0.08 }}
                      className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-[20px] border border-white bg-white/75 p-3.5 text-left transition-colors hover:bg-white sm:flex sm:flex-col sm:items-start sm:p-4"
                    >
                      <span className="text-[14px] font-medium">{t(`card.${c.key}.title`)}</span>
                      <span className="col-start-1 mt-1 text-[12px] leading-relaxed text-muted sm:mt-1.5">
                        {t(`card.${c.key}.body`)}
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
                        m.from === "you"
                          ? "bg-ink text-white"
                          : m.failed
                            ? "bg-danger-soft text-danger"
                            : "bg-white/90 text-ink",
                      )}
                    >
                      <p dir="auto" className="whitespace-pre-line">
                        {m.text}
                      </p>
                      {m.candidates?.length ? (
                        <ul className="mt-3 grid gap-1.5">
                          {m.candidates.map((c) => (
                            <li key={c.candidateId}>
                              <Link
                                href={`${base}/candidates/${c.candidateId}`}
                                className="flex items-center justify-between gap-3 rounded-2xl bg-accent-soft/60 px-3 py-2 text-[12.5px] hover:bg-accent-soft"
                              >
                                <span className="min-w-0">
                                  <span className="font-medium">{c.name}</span>
                                  <span className="ms-2 text-muted">{c.note}</span>
                                </span>
                                <Icon name="arrowUpRight" className="h-3.5 w-3.5 shrink-0" />
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {m.actions?.map((x) => {
                        const state = done[x.applicationId];
                        return (
                          <div
                            key={x.applicationId}
                            className="mt-3 rounded-2xl border border-line bg-surface px-3 py-2.5 text-[12.5px]"
                          >
                            <p>
                              {t("moveProposal", { name: x.candidateName, stage: x.toStageLabel })}
                            </p>
                            {x.reason ? <p className="mt-0.5 text-muted">{x.reason}</p> : null}
                            {state === "moved" ? (
                              <p className="mt-2 text-success">{t("moved")}</p>
                            ) : state && state !== "moving" ? (
                              <p role="alert" className="mt-2 text-danger">
                                {state}
                              </p>
                            ) : (
                              <button
                                type="button"
                                disabled={state === "moving"}
                                onClick={() => void move(x)}
                                className="mt-2 rounded-full bg-ink px-3.5 py-1.5 text-[12.5px] text-white disabled:opacity-60"
                              >
                                {state === "moving" ? t("moving") : t("confirmMove")}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </motion.li>
                ))}
                {typing ? (
                  <li className="flex gap-3" aria-label={t("thinking")}>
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
                <li ref={endRef} aria-hidden className="h-px" />
              </motion.ol>
            )}
          </AnimatePresence>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!q.trim() || typing) return;
            void ask(q.trim());
            setQ("");
          }}
          className="sticky bottom-[calc(max(12px,env(safe-area-inset-bottom))+80px)] mx-auto flex w-full max-w-3xl items-center gap-2 md:static"
        >
          <label className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-full border border-white bg-white/95 px-5">
            <Icon name="plus" className="h-4 w-4 shrink-0" />
            <span className="sr-only">{ta("askAnything")}</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={ta("placeholder")}
              className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-subtle sm:text-[14px]"
            />
          </label>
          <button
            type="submit"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent hover:bg-[#e6ddff]"
          >
            <Icon name={q ? "arrowRight" : "mic"} className="h-5 w-5" />
            <span className="sr-only">{t("send")}</span>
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
                    aria-label={t("closeHistory")}
                    onClick={() => setHistory(false)}
                    className="absolute inset-0 bg-ink/25"
                  />
                  <motion.div
                    role="dialog"
                    aria-label={t("previous")}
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
                      <Icon name="plus" className="h-4 w-4" /> {t("newChat")}
                    </button>
                    <p className="mt-5 px-2 text-[11px] text-subtle">{t("previous")}</p>
                    <ul className="mt-1">
                      {recent.map((c) => (
                        <li key={c}>
                          <button
                            type="button"
                            onClick={() => {
                              setHistory(false);
                              void ask(c, []);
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

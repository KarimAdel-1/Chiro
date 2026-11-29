"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import { Icon } from "../icons";
import { CountUp } from "../motion/count-up";
import { EASE_OUT } from "../motion/reveal";
import { defaultLabel } from "@/i18n/labels";
import { cx } from "../ui";
import { PanelHeader, RoundButton } from "./kit";
import { LocalDateTime } from "./local-time";

/* ------------------------------------------------------------------ Gauge */

/** Semicircle gauge (designs: "Hiring ratio", "Hiring insights"). */
export function Gauge({
  value,
  max = 100,
  label,
  display,
  decimals = 0,
}: {
  value: number;
  max?: number;
  label: string;
  display?: number;
  decimals?: number;
}) {
  const pct = Math.max(0, Math.min(1, value / max));
  const d = "M 16 104 A 88 88 0 0 1 192 104";
  return (
    <div className="relative mx-auto w-full max-w-[260px]">
      <svg viewBox="0 0 208 112" className="w-full overflow-visible">
        <path d={d} fill="none" stroke="#e4e4df" strokeWidth="5" strokeLinecap="round" />
        <motion.path
          d={d}
          fill="none"
          stroke="#0d0d10"
          strokeWidth="13"
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0 }}
          whileInView={{ pathLength: pct, opacity: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 1.6, ease: EASE_OUT, delay: 0.2 }}
        />
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <p className="text-[40px] leading-none font-light tracking-[-0.04em]">
          {decimals ? (
            (display ?? value).toFixed(decimals)
          ) : (
            <CountUp to={display ?? value} duration={1.6} delay={0.2} />
          )}
        </p>
        <p className="mt-1.5 text-[12px] text-subtle">{label}</p>
      </div>
    </div>
  );
}

export function GaugeCard({
  title,
  subtitle,
  value,
  max,
  display,
  decimals,
  label,
  legend,
  href,
}: {
  title: string;
  subtitle?: string;
  value: number;
  max?: number;
  display?: number;
  decimals?: number;
  label: string;
  legend?: { label: string; value: string; tone: string }[];
  href?: string;
}) {
  return (
    <section className="rounded-[24px] border border-white/90 bg-white/70 p-5 backdrop-blur-xl">
      <PanelHeader
        title={title}
        subtitle={subtitle}
        action={<RoundButton icon="more" label={title} href={href} />}
      />
      <div className="mt-6">
        <Gauge value={value} max={max} display={display} decimals={decimals} label={label} />
      </div>
      {legend ? (
        <ul className="mt-6 space-y-2.5">
          {legend.map((l) => (
            <li key={l.label} className="flex items-center gap-2.5 text-[12.5px]">
              <span className={cx("h-2 w-6 rounded-full", l.tone)} />
              <span className="flex-1 text-muted">{l.label}</span>
              <span className="font-medium tabular-nums">{l.value}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ Pipeline mix */

/** Coloured segment bar with a legend (designs: "Acquisitions"). */
export function PipelineMix({
  title,
  items,
}: {
  title: string;
  items: { label: string; value: number; tone: string }[];
}) {
  const total = items.reduce((a, i) => a + i.value, 0);
  return (
    <section className="rounded-[24px] border border-white/90 bg-white/70 p-5 backdrop-blur-xl">
      <PanelHeader title={title} action={<RoundButton icon="more" label={title} />} />
      <div className="mt-6 flex gap-1.5">
        {items.map((i, idx) => (
          <motion.span
            key={i.label}
            className={cx("block h-3 origin-left rounded-full", i.tone)}
            style={{ flexGrow: i.value }}
            initial={{ scaleX: 0 }}
            whileInView={{ scaleX: 1 }}
            viewport={{ once: true }}
            transition={{ duration: 0.9, ease: EASE_OUT, delay: 0.15 + idx * 0.12 }}
          />
        ))}
      </div>
      <ul className="mt-6 space-y-3">
        {items.map((i) => (
          <li key={i.label} className="flex items-center gap-2.5 text-[13px]">
            <span className={cx("h-2.5 w-6 rounded-full", i.tone)} />
            <span className="flex-1 text-ink">{i.label}</span>
            <span className="text-muted tabular-nums">{Math.round((i.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ Schedule */

export type ScheduleItem = {
  dayOffset: number;
  time: string;
  title: string;
  kind: string;
  href?: string;
};

/** Week strip + kind tabs + time list (designs: "Schedule"). Dates come from the server. */
export function ScheduleWidget({
  days,
  items,
  kinds,
  href,
}: {
  days: { offset: number; weekday: string; date: number }[];
  items: ScheduleItem[];
  kinds: string[];
  href?: string;
}) {
  const t = useTranslations("widgets");
  const td = useTranslations("defaults");
  const [day, setDay] = useState(0);
  const [kind, setKind] = useState<string | null>(null);
  const list = items
    .filter((i) => i.dayOffset === day && (!kind || i.kind === kind))
    .sort((a, b) => a.time.localeCompare(b.time));
  // An empty day offers the next day in the strip that has interviews.
  const nextDay = days.find(
    (d) =>
      d.offset > day && items.some((i) => i.dayOffset === d.offset && (!kind || i.kind === kind)),
  );

  return (
    <section className="rounded-[24px] border border-white/90 bg-white/70 p-5 backdrop-blur-xl">
      <PanelHeader
        title={t("schedule")}
        action={<RoundButton icon="arrowUpRight" label={t("openInterviews")} href={href} />}
      />
      <div className="mt-5 grid grid-cols-6 gap-1 text-center">
        {days.map((d) => {
          const active = d.offset === day;
          const has = items.some((i) => i.dayOffset === d.offset);
          return (
            <button
              key={d.offset}
              type="button"
              onClick={() => setDay(d.offset)}
              aria-pressed={active}
              className={cx(
                "relative mx-auto flex w-full max-w-[56px] flex-col items-center gap-1.5 rounded-full py-2.5 text-[11px] transition-colors",
                active ? "text-white" : "text-subtle hover:text-ink",
              )}
            >
              {active ? (
                <motion.span
                  layoutId="schedule-day"
                  className="absolute inset-0 rounded-full bg-ink"
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                />
              ) : null}
              <span className="relative">{d.weekday}</span>
              <span
                className={cx(
                  "relative text-[17px] leading-none tabular-nums",
                  active ? "font-medium" : "text-ink",
                )}
              >
                {d.date}
              </span>
              <span
                className={cx(
                  "relative h-1 w-1 rounded-full",
                  has ? (active ? "bg-accent" : "bg-ink/30") : "bg-transparent",
                )}
              />
            </button>
          );
        })}
      </div>

      <div className="mt-5 flex gap-4 border-b border-line text-[12.5px]">
        {[null, ...kinds].map((k) => (
          <button
            key={k ?? "all"}
            type="button"
            onClick={() => setKind(k)}
            className={cx(
              "-mb-px border-b-2 pb-2 whitespace-nowrap transition-colors",
              kind === k ? "border-ink text-ink" : "border-transparent text-subtle hover:text-ink",
            )}
          >
            {k ? defaultLabel(td, "round", k) : t("all")}
          </button>
        ))}
      </div>

      <ul className="mt-2 min-h-[132px]">
        {list.length === 0 ? (
          <li className="flex flex-col items-center gap-2 py-6 text-center text-[12.5px] text-subtle">
            {t("nothingScheduled")}
            {nextDay ? (
              <button
                type="button"
                onClick={() => setDay(nextDay.offset)}
                className="rounded-full border border-line/70 bg-white px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-surface"
              >
                {t("nextOn", { day: `${nextDay.weekday} ${nextDay.date}` })}
              </button>
            ) : null}
          </li>
        ) : (
          list.map((i, idx) => (
            <motion.li
              key={`${day}-${kind}-${i.time}-${i.title}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: EASE_OUT, delay: idx * 0.06 }}
            >
              <Link
                href={i.href ?? "#"}
                className="flex items-center gap-4 rounded-2xl px-2 py-3 text-[13px] hover:bg-white"
              >
                <span className="w-11 shrink-0 text-muted tabular-nums">{i.time}</span>
                <span className="h-5 w-px bg-line" />
                <span className="min-w-0 flex-1 truncate">{i.title}</span>
              </Link>
            </motion.li>
          ))
        )}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ Ratio card */

/** "+33% this week" with striped bars (designs: "Applying ratio"). */
export function RatioCard({
  title,
  subtitle,
  value,
  current,
  previous,
  currentLabel,
  previousLabel,
  href,
}: {
  title: string;
  subtitle: string;
  value: number;
  current: number;
  previous: number;
  currentLabel?: string;
  previousLabel?: string;
  href?: string;
}) {
  const t = useTranslations("widgets");
  const max = Math.max(current, previous);
  return (
    <section className="rounded-[24px] border border-white/90 bg-white/70 p-5 backdrop-blur-xl">
      <PanelHeader
        title={title}
        subtitle={subtitle}
        action={<RoundButton icon="arrowUpRight" label={title} href={href} />}
      />
      <p className="mt-8 text-[48px] leading-none font-light tracking-[-0.045em]">
        <CountUp to={value} prefix={value >= 0 ? "+" : ""} duration={1.6} />
        <span className="text-[24px]">%</span>
      </p>
      <div className="mt-6 grid grid-cols-2 gap-3 text-[11px] text-subtle">
        {[
          { label: currentLabel ?? t("thisWeek"), v: current, on: true },
          { label: previousLabel ?? t("lastWeek"), v: previous, on: false },
        ].map((b) => (
          <div key={b.label}>
            <p className="mb-2 flex justify-between">
              <span>{b.label}</span>
              <span className="text-ink tabular-nums">{b.v}</span>
            </p>
            <div className="h-11 overflow-hidden rounded-xl bg-ink/[0.04]">
              <motion.div
                className={cx(
                  "h-full origin-left rounded-xl",
                  b.on
                    ? "bg-[repeating-linear-gradient(90deg,#0d0d10_0_3px,transparent_3px_6px)]"
                    : "bg-ink/[0.06]",
                )}
                initial={{ scaleX: 0 }}
                whileInView={{ scaleX: b.v / max }}
                viewport={{ once: true }}
                transition={{ duration: 1.2, ease: EASE_OUT, delay: 0.2 }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ Desktop app card */

/** Revokes the desktop app's sessions for this user (spec 06 Req 1.7). */
function SignOutDesktop() {
  const t = useTranslations("desktopCard");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await api("/desktop/sessions", { method: "DELETE" });
        setBusy(false);
        router.refresh();
      }}
      className="w-fit text-muted underline-offset-2 hover:text-ink hover:underline disabled:opacity-50"
    >
      {busy ? t("signingOut") : t("signOut")}
    </button>
  );
}

/**
 * Spec 06 Req 27.2: the download link (when one is configured) and whether the desktop app is
 * signed in for this user, from their latest `KiviroDesktop/` session. It never claims a device.
 */
export function DesktopAppCard({
  downloadUrl,
  presence,
}: {
  downloadUrl: string | null;
  presence: { version: string | null; lastActiveAt: string } | null;
}) {
  const t = useTranslations("desktopCard");
  return (
    <section className="relative isolate overflow-hidden rounded-[24px] border border-white/90 bg-white/70 p-5 backdrop-blur-xl">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-ink text-white">
        <Icon name="desktop" className="h-[18px] w-[18px]" />
      </span>
      <h2 className="mt-5 text-[17px] font-medium tracking-[-0.01em]">{t("title")}</h2>
      <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{t("body")}</p>
      {presence ? (
        <div className="mt-4 grid gap-2 text-[12px]">
          <span className="flex items-center gap-2 text-success">
            <span className="h-2 w-2 rounded-full bg-success" />
            <span>
              {t("signedIn")} <LocalDateTime iso={presence.lastActiveAt} />
            </span>
          </span>
          <SignOutDesktop />
        </div>
      ) : (
        <div className="mt-4 flex items-center gap-2 text-[12px] text-subtle">
          <span className="h-2 w-2 rounded-full bg-line-strong" />
          {t("notSignedIn")}
        </div>
      )}
      {presence ? (
        // Installed and signed in: open it (it starts, or comes to the front if it's running).
        <a
          href="kiviro://open"
          className="mt-5 flex h-10 w-full items-center justify-center gap-2 rounded-full bg-ink text-[13px] font-medium text-white hover:bg-[#26262c]"
        >
          <Icon name="desktop" className="h-4 w-4" /> {t("open")}
        </a>
      ) : downloadUrl ? (
        <a
          href={downloadUrl}
          className="mt-5 flex h-10 w-full items-center justify-center gap-2 rounded-full bg-ink text-[13px] font-medium text-white hover:bg-[#26262c]"
        >
          <Icon name="arrowDown" className="h-4 w-4" /> {t("download")}
        </a>
      ) : null}
      {presence ? (
        downloadUrl ? (
          <p className="mt-2 text-[11.5px] text-subtle">
            {t("notHere")}{" "}
            <a href={downloadUrl} className="font-medium text-ink underline underline-offset-2">
              {t("download")}
            </a>
          </p>
        ) : null
      ) : downloadUrl ? (
        <>
          <p className="mt-2 text-[11.5px] text-subtle">
            {t("installed")}{" "}
            <a href="kiviro://open" className="font-medium text-ink underline underline-offset-2">
              {t("open")}
            </a>
          </p>
          <p className="mt-2 text-[11.5px] leading-relaxed text-subtle">{t("windowsNote")}</p>
        </>
      ) : (
        <p className="mt-5 text-[12px] text-subtle">{t("soon")}</p>
      )}
    </section>
  );
}

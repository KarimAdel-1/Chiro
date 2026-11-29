"use client";

import { motion } from "motion/react";
import { useTranslations } from "next-intl";
import type { ReportPdfModel } from "@/lib/report-pdf-model";
import { Icon } from "../icons";
import { LogoMark } from "../logo";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";

/**
 * The interview report as a page (spec 03 D16, D17): the same document as the PDF, section by
 * section, in the app's design. Written by the AI; read-only (nobody edits it, D17).
 */

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <motion.section
      // Shown on load (not on scroll): a fast scroll, a print or a screenshot never sees a blank
      // report.
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: EASE_OUT, delay: Math.min(n, 6) * 0.05 }}
      className="mt-7"
    >
      <h3 className="flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.01em]">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink text-[11px] font-semibold text-white">
          {n}
        </span>
        {title}
      </h3>
      <div dir="auto" className="mt-2.5 text-[13.5px] leading-relaxed text-muted">
        {children}
      </div>
    </motion.section>
  );
}

function Bullets({ items, tone, empty }: { items: string[]; tone: string; empty: string }) {
  if (!items.length) return <p>{empty}</p>;
  return (
    <ul className="space-y-1.5">
      {items.map((t, i) => (
        <li key={i} dir="auto" className="flex gap-2.5">
          <span className={cx("mt-[8px] h-1.5 w-1.5 shrink-0 rounded-full", tone)} />
          {t}
        </li>
      ))}
    </ul>
  );
}

export function ReportDocument({
  m,
  pdfHref,
  notice,
}: {
  m: ReportPdfModel;
  /** The PDF download, for approved reports. */
  pdfHref: string | null;
  /** A reviewer's note above the document (the checker's flags, a draft label). */
  notice?: React.ReactNode;
}) {
  const t = useTranslations("report");
  return (
    <article className="rounded-[24px] border border-white/90 bg-white/80 p-5 backdrop-blur-xl sm:p-8">
      <header className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-[17px] font-semibold tracking-[-0.035em]">
          <LogoMark className="h-6 w-6" /> Kiviro
        </span>
        <span className="flex items-center gap-2">
          <span
            className={cx(
              "rounded-full px-2.5 py-1 text-[11.5px] font-medium",
              m.approved ? "bg-success-soft text-success" : "bg-accent-soft text-accent-strong",
            )}
          >
            {m.approved ? t("approved") : t("draft")}
            <span className="hidden sm:inline"> · {t("badge")}</span>
          </span>
          {pdfHref ? (
            <a
              href={pdfHref}
              download
              className="flex h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 text-[12.5px] font-medium whitespace-nowrap text-white hover:bg-[#26262c]"
            >
              <Icon name="arrowRight" className="h-3.5 w-3.5 rotate-90" />
              {t("download")}
            </a>
          ) : null}
        </span>
      </header>
      <motion.div
        aria-hidden="true"
        className="mt-4 h-1 origin-left rounded-full rtl:origin-right bg-[linear-gradient(90deg,#ffd66e,#ff8fd6_30%,#9a86ff_60%,#a9bcff)]"
        initial={{ scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={{ duration: 0.8, ease: EASE_OUT }}
      />

      {notice ? <div className="mt-5">{notice}</div> : null}

      <div className="mt-5 rounded-[20px] bg-canvas p-5 sm:p-6">
        <h2 className="text-[22px] leading-tight font-medium tracking-[-0.03em] sm:text-[26px]">
          {m.kind ? t("titleKind", { kind: m.kind }) : t("title")}
        </h2>
        <dl className="mt-4 grid gap-2.5 sm:grid-cols-[1fr_1fr_0.6fr]">
          {[
            [t("candidate"), m.candidateName],
            [t("jobRole"), m.roleTitle],
            [t("date"), m.date],
          ].map(([k, v]) => (
            <div key={k} className="rounded-2xl bg-white px-3.5 py-3">
              <dt className="text-[10.5px] tracking-[0.06em] text-subtle uppercase">{k}</dt>
              <dd className="mt-0.5 text-[14px] font-medium text-ink">{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      <Section n={1} title={t("overview")}>
        <p>{m.overview}</p>
      </Section>
      <Section n={2} title={t("summary")}>
        <p dir="auto">{m.summary || t("noSummary")}</p>
      </Section>
      <Section n={3} title={t("strengths")}>
        <Bullets items={m.strengths} tone="bg-success" empty={t("none")} />
      </Section>
      <Section n={4} title={t("improvements")}>
        <Bullets items={m.improvements} tone="bg-warning" empty={t("none")} />
      </Section>
      <Section n={5} title={t("scoring")}>
        <div className="overflow-hidden rounded-2xl border border-line">
          <div className="grid grid-cols-[1fr_auto_1.4fr] gap-3 sm:grid-cols-[1.1fr_0.55fr_1.6fr] bg-canvas px-4 py-2.5 text-[10.5px] tracking-[0.05em] text-subtle uppercase">
            <span>{t("area")}</span>
            <span className="text-center whitespace-nowrap">{t("scoreOf10")}</span>
            <span>{t("comments")}</span>
          </div>
          {m.scores.map((r) => (
            <div
              key={r.area}
              className="grid grid-cols-[1fr_auto_1.4fr] gap-3 sm:grid-cols-[1.1fr_0.55fr_1.6fr] items-center border-t border-line px-4 py-3 text-[13px]"
            >
              <span className="font-medium text-ink">{r.area}</span>
              <span className="text-center">
                <span
                  className={cx(
                    "inline-block min-w-10 rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold tabular-nums",
                    r.proposed
                      ? "border border-dashed border-accent/40 text-accent-strong"
                      : "bg-accent-soft text-accent-strong",
                  )}
                  title={r.proposed ? t("proposedTitle") : undefined}
                >
                  {r.score}
                </span>
              </span>
              <span dir="auto">{r.comment}</span>
            </div>
          ))}
        </div>
        {m.scores.some((r) => r.proposed) ? (
          <p className="mt-2 text-[11.5px] text-subtle">{t("dashed")}</p>
        ) : null}
      </Section>
      <Section n={6} title={t("verdict")}>
        <div className="rounded-[20px] bg-accent-soft p-5">
          <p className="flex flex-wrap items-end gap-x-2.5">
            <span className="text-[34px] leading-none font-semibold tracking-[-0.04em] text-accent-strong">
              {m.insufficient ? t("insufficient") : m.overall}
            </span>
            <span className="mb-1 text-[12px] text-accent-strong">{t("overall")}</span>
          </p>
          <p className="mt-4 text-[10.5px] tracking-[0.06em] text-subtle uppercase">
            {t("recommendation")}
          </p>
          <p dir="auto" className="mt-1 text-[13.5px] leading-relaxed text-ink">
            {m.verdict ?? t("tooThin")}
          </p>
          {m.flags.map((f) => (
            <p
              key={f}
              className="mt-3 rounded-xl bg-danger-soft px-3 py-2 text-[12.5px] text-danger"
            >
              {t("knockOut", { label: f })}
            </p>
          ))}
        </div>
      </Section>

      <footer className="mt-8 border-t border-line pt-3 text-[11.5px] text-subtle">
        {m.approvedBy ? `${t("approvedBy", { name: m.approvedBy })} · ` : ""}
        {t("footer", { v: m.version })}
      </footer>
    </article>
  );
}

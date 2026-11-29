"use client";

import type { PersonaCv } from "@ii/validation";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { Dialog } from "../app/forms";
import { Icon } from "../icons";

/** "2021-03" → "2021"; "present" → the word for it. */
function year(v: string | null, present: string): string {
  if (!v) return "";
  return v === "present" ? present : v.slice(0, 4);
}
const span = (a: string, b: string) => [a, b].filter(Boolean).join(" – ");

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h3 className="border-b border-ink/80 pb-1 text-[13px] font-bold tracking-[0.06em] uppercase">
        {title}
      </h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** A list of short items separated by thin bars, wrapping like the template's skills row. */
function Bars({ items }: { items: ReactNode[] }) {
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1.5 text-[13.5px]">
      {items.map((item, i) => (
        <span key={i} className="flex items-center gap-3">
          {item}
          {i < items.length - 1 ? <span aria-hidden className="h-3.5 w-px bg-ink/40" /> : null}
        </span>
      ))}
    </p>
  );
}

/**
 * A simulated candidate's CV as a one-page document (the owner's template: centred name and
 * title, then Summary, Experience, Education, Skills, Languages, Certificates). Instead of
 * contact details, a line says the person is simulated, so the CV can't pass for a real one.
 */
export function PersonaCvDocument({ name, cv }: { name: string; cv: PersonaCv }) {
  const t = useTranslations("personaCv");
  const present = t("present");
  return (
    <article className="mx-auto max-w-[680px] bg-white px-6 py-8 font-serif text-ink sm:px-10">
      <header className="text-center">
        <h2 className="text-[30px] leading-tight font-bold tracking-[-0.01em]">{name}</h2>
        {cv.headline ? <p className="mt-1 text-[17px] italic">{cv.headline}</p> : null}
        <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 font-sans text-[12px] text-accent-strong">
          <Icon name="spark" className="h-3.5 w-3.5" />
          {t("simulated")}
        </p>
      </header>

      {cv.summary ? (
        <Section title={t("summary")}>
          <p className="text-[13.5px] leading-relaxed">{cv.summary}</p>
        </Section>
      ) : null}

      {cv.experience.length ? (
        <Section title={t("experience")}>
          <div className="grid gap-4">
            {cv.experience.map((e, i) => (
              <div key={i}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-[13.5px]">
                  <p>
                    <span className="font-bold">{e.company}</span>
                    {e.title ? <span className="italic">, {e.title}</span> : null}
                  </p>
                  <p className="tabular-nums">
                    {span(year(e.start, present), year(e.end, present))}
                  </p>
                </div>
                {e.points.length ? (
                  <ul className="mt-1 grid gap-0.5 ps-4 text-[13.5px] leading-relaxed">
                    {e.points.map((p, k) => (
                      <li
                        key={k}
                        className="relative ps-3 before:absolute before:start-0 before:content-['-']"
                      >
                        {p}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      {cv.education.length ? (
        <Section title={t("education")}>
          <div className="grid gap-2">
            {cv.education.map((e, i) => (
              <div
                key={i}
                className="flex flex-wrap items-baseline justify-between gap-x-4 text-[13.5px]"
              >
                <p>
                  <span className="font-bold">{e.institution}</span>
                  {e.qualification ? <span className="italic">, {e.qualification}</span> : null}
                </p>
                <p className="tabular-nums">{span(year(e.start, present), year(e.end, present))}</p>
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      {cv.skills.length ? (
        <Section title={t("skills")}>
          <Bars items={cv.skills} />
        </Section>
      ) : null}

      {cv.languages.length ? (
        <Section title={t("languages")}>
          <Bars
            items={cv.languages.map((l) => (
              <span key={l.name}>
                <span className="font-bold">{l.name}</span>
                {l.level ? ` (${l.level})` : ""}
              </span>
            ))}
          />
        </Section>
      ) : null}

      {cv.certificates.length ? (
        <Section title={t("certificates")}>
          <Bars items={cv.certificates} />
        </Section>
      ) : null}
    </article>
  );
}

/** "View CV": the simulated candidate's CV in a dialog. */
export function PersonaCvButton({ name, cv }: { name: string; cv: PersonaCv }) {
  const t = useTranslations("personaCv");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-white px-3.5 text-[12.5px] font-medium hover:bg-surface"
      >
        <Icon name="doc" className="h-3.5 w-3.5" />
        {t("view")}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t("title", { name })} wide>
        <div
          data-lenis-prevent
          className="max-h-[70dvh] overflow-y-auto overscroll-contain rounded-2xl border border-line"
        >
          <PersonaCvDocument name={name} cv={cv} />
        </div>
      </Dialog>
    </>
  );
}

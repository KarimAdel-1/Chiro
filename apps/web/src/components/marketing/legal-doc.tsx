import Link from "next/link";
import type { ReactNode } from "react";
import { FadeIn, RevealWords } from "../motion/reveal";
import { Container } from "../ui";

/**
 * Legal document layout (Privacy, Terms): document title, status line, a sticky table of contents
 * and readable long-form text.
 */
export function LegalDoc({
  title,
  updated,
  notice,
  sections,
}: {
  title: string;
  updated: string;
  notice?: ReactNode;
  sections: { id: string; title: string; body: ReactNode }[];
}) {
  return (
    <>
      <section className="pt-14 pb-12 sm:pt-20">
        <Container>
          <FadeIn trigger="mount" delay={0.1} y={6}>
            <p className="text-[11px] font-medium tracking-[0.04em] text-ink/70 uppercase">Legal</p>
          </FadeIn>
          <RevealWords as="h1" text={title} className="text-display mt-5 text-ink" delay={0.2} />
          <FadeIn trigger="mount" delay={0.7} y={6}>
            <p className="mt-6 text-[13.5px] text-subtle">Last updated {updated}</p>
            {notice ? (
              <p className="mt-4 max-w-2xl rounded-2xl border border-warning/20 bg-warning-soft px-4 py-3 text-[13.5px] text-warning">
                {notice}
              </p>
            ) : null}
          </FadeIn>
        </Container>
      </section>
      <Container className="grid gap-12 border-t border-line pt-12 pb-24 lg:grid-cols-[220px_1fr]">
        <nav aria-label="On this page" className="lg:sticky lg:top-24 lg:self-start">
          <p className="text-[12px] font-medium text-subtle">On this page</p>
          <ol className="mt-3 space-y-1">
            {sections.map((s) => (
              <li key={s.id}>
                <Link
                  href={`#${s.id}`}
                  className="flex gap-2 rounded-lg py-1.5 text-[13.5px] text-muted transition-colors hover:text-ink"
                >
                  {s.title}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
        <article className="max-w-3xl">
          {sections.map((s) => (
            <FadeIn key={s.id}>
              <section id={s.id} className="scroll-mt-28 border-b border-line py-10 first:pt-0">
                <h2 className="text-[22px] font-medium tracking-[-0.03em]">{s.title}</h2>
                <div className="mt-4 space-y-4 text-[15.5px] leading-relaxed text-muted [&_li]:ml-5 [&_li]:list-disc [&_strong]:font-medium [&_strong]:text-ink [&_ul]:space-y-2">
                  {s.body}
                </div>
              </section>
            </FadeIn>
          ))}
        </article>
      </Container>
    </>
  );
}

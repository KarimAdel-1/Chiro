import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/icons";
import { FinalCta } from "@/components/marketing/final-cta";
import { WorkflowShowcase } from "@/components/marketing/animated/scenes";
import { SolutionDashboard } from "@/components/marketing/animated/solution-dashboards";
import { LinkTiles, SectionShell } from "@/components/marketing/page-blocks";
import { SectionHeading } from "@/components/marketing/section-heading";
import { DiagonalGlow } from "@/components/motion/gradient-field";
import { FadeIn, FadeItem, RevealWords, Stagger } from "@/components/motion/reveal";
import { ButtonLink, Container } from "@/components/ui";
import { getProduct } from "@/lib/content/products";
import { SOLUTIONS, getSolution } from "@/lib/content/solutions";

export function generateStaticParams() {
  return SOLUTIONS.map((s) => ({ slug: s.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const s = getSolution((await params).slug);
  return s ? { title: `For ${s.audience.toLowerCase()}`, description: s.description } : {};
}

/** Audience page: centred hero with a wide product stage, challenges → answers, workflow, modules. */
export default async function SolutionPage({ params }: { params: Promise<{ slug: string }> }) {
  const s = getSolution((await params).slug);
  if (!s) notFound();
  const modules = s.modules.map((m) => getProduct(m)).filter((m) => m !== undefined);
  const others = SOLUTIONS.filter((x) => x.slug !== s.slug);

  return (
    <>
      <section className="relative overflow-hidden pt-12 pb-10 sm:pt-16">
        <Container className="relative flex flex-col items-center text-center">
          <FadeIn trigger="mount" delay={0.1} y={6}>
            <Link
              href="/solutions"
              className="inline-flex items-center gap-2 rounded-full border border-line bg-surface-raised px-3 py-1.5 text-[12.5px] font-medium"
            >
              <Icon name={s.icon} className="h-4 w-4" />
              For {s.audience.toLowerCase()}
            </Link>
          </FadeIn>
          <RevealWords
            as="h1"
            text={s.title}
            className="text-display mt-6 max-w-[18ch] text-ink"
            delay={0.25}
          />
          <FadeIn trigger="mount" delay={0.9} y={8}>
            <p className="mx-auto mt-6 max-w-xl text-[15.5px] leading-relaxed text-muted">
              {s.description}
            </p>
          </FadeIn>
          <FadeIn
            trigger="mount"
            delay={1.05}
            y={8}
            className="mt-8 flex flex-wrap justify-center gap-2"
          >
            <ButtonLink href="/sign-up">
              Start free <Icon name="arrowRight" className="h-4 w-4" />
            </ButtonLink>
            <ButtonLink href="/contact" variant="secondary">
              Talk to us
            </ButtonLink>
          </FadeIn>
        </Container>
      </section>

      {/* Wide product stage with the diagonal light behind it. */}
      <section className="relative pt-6 pb-20">
        <DiagonalGlow />
        <Container>
          <FadeIn y={40}>
            <div className="mx-auto max-w-5xl rounded-[30px] border border-white/80 bg-white/40 p-2 backdrop-blur-xl sm:p-3">
              <SolutionDashboard slug={s.slug} />
            </div>
          </FadeIn>
        </Container>
      </section>

      <SectionShell>
        <SectionHeading
          title={["What gets in the way,", "and how we help"]}
          description={`Built around how ${s.audience.toLowerCase()} actually work.`}
        />
        <Stagger as="ul" className="mt-12 border-t border-line" stagger={0.08}>
          {s.challenges.map((c) => (
            <FadeItem
              as="li"
              key={c.problem}
              className="grid gap-4 border-b border-line py-7 md:grid-cols-[1fr_auto_1.2fr] md:items-center md:gap-10"
            >
              <p className="text-[17px] text-subtle line-through decoration-line-strong decoration-1">
                {c.problem}
              </p>
              <span className="hidden h-9 w-9 items-center justify-center rounded-full bg-ink text-white md:flex">
                <Icon name="arrowRight" className="h-4 w-4" />
              </span>
              <p className="text-[17px] leading-relaxed font-medium tracking-[-0.01em] text-ink">
                {c.answer}
              </p>
            </FadeItem>
          ))}
        </Stagger>
      </SectionShell>

      <SectionShell>
        <SectionHeading title={["How your day", "comes together"]} description={s.outcome} />
        <div className="mt-14">
          <WorkflowShowcase stages={s.workflow} />
        </div>
      </SectionShell>

      <SectionShell>
        <SectionHeading title={["The modules", "you'll use most"]} />
        <div className="mt-10">
          <LinkTiles
            items={modules.map((m) => ({
              href: `/product/${m.slug}`,
              icon: m.icon,
              title: m.name,
              body: m.tagline,
            }))}
          />
        </div>
        <div className="mt-14 flex flex-wrap items-center gap-3 border-t border-line pt-8 text-[13.5px] text-muted">
          <span>Also built for:</span>
          {others.map((o) => (
            <Link
              key={o.slug}
              href={`/solutions/${o.slug}`}
              className="rounded-full border border-line px-3 py-1.5 font-medium text-ink/80 transition-colors hover:border-ink hover:text-ink"
            >
              {o.audience}
            </Link>
          ))}
        </div>
      </SectionShell>

      <FinalCta />
    </>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/icons";
import { Faq } from "@/components/landing/faq";
import { FinalCta } from "@/components/marketing/final-cta";
import {
  FeatureRow,
  LinkTiles,
  SafeguardBand,
  SectionShell,
} from "@/components/marketing/page-blocks";
import { CapabilityBento } from "@/components/marketing/animated/bento";
import { ProductHowItWorks } from "@/components/marketing/animated/scenes";
import { ProductVisual } from "@/components/marketing/product-visuals";
import { SectionHeading } from "@/components/marketing/section-heading";
import { FadeIn, RevealWords } from "@/components/motion/reveal";
import { ButtonLink, Container, cx } from "@/components/ui";
import { PRODUCTS, getProduct } from "@/lib/content/products";

export function generateStaticParams() {
  return PRODUCTS.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const p = getProduct((await params).slug);
  return p ? { title: p.name, description: p.description } : {};
}

const STAGE: Record<string, string> = {
  warm: "bg-[radial-gradient(70%_70%_at_0%_100%,rgb(255_196_110/0.85),transparent_65%),radial-gradient(60%_60%_at_100%_0%,rgb(255_160_150/0.5),transparent_65%),linear-gradient(140deg,#fff6ea,#fdeee6)]",
  lilac:
    "bg-[radial-gradient(70%_70%_at_100%_0%,rgb(178_140_255/0.65),transparent_65%),radial-gradient(60%_60%_at_0%_100%,rgb(255_143_214/0.45),transparent_65%),linear-gradient(140deg,#f6f0ff,#fbeefa)]",
  blue: "bg-[radial-gradient(70%_70%_at_100%_100%,rgb(150_168_255/0.65),transparent_65%),radial-gradient(60%_60%_at_0%_0%,rgb(190_220_255/0.6),transparent_65%),linear-gradient(140deg,#eef3ff,#f2f0ff)]",
  peach:
    "bg-[radial-gradient(70%_70%_at_0%_0%,rgb(255_214_110/0.65),transparent_65%),radial-gradient(60%_60%_at_100%_100%,rgb(255_128_196/0.5),transparent_65%),linear-gradient(140deg,#fff8e6,#ffeef4)]",
  mint: "bg-[radial-gradient(70%_70%_at_100%_0%,rgb(140_220_190/0.6),transparent_65%),radial-gradient(60%_60%_at_0%_100%,rgb(170_200_255/0.5),transparent_65%),linear-gradient(140deg,#ecfaf3,#eef3ff)]",
  rose: "bg-[radial-gradient(70%_70%_at_0%_100%,rgb(255_143_214/0.6),transparent_65%),radial-gradient(60%_60%_at_100%_0%,rgb(154_134_255/0.5),transparent_65%),linear-gradient(140deg,#fff0f7,#f3eeff)]",
};

/** Product module page: hero with live product UI, steps, capabilities, spotlight, safeguards. */
export default async function ProductModulePage({ params }: { params: Promise<{ slug: string }> }) {
  const p = getProduct((await params).slug);
  if (!p) notFound();
  const related = PRODUCTS.filter((x) => x.slug !== p.slug).slice(0, 3);

  return (
    <>
      {/* Hero: text left, the module's product UI on a tinted stage right. */}
      <section className="pt-10 pb-16 sm:pt-14 sm:pb-24">
        <Container>
          <FadeIn trigger="mount" delay={0.1} y={6}>
            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-2 text-[13px] text-subtle"
            >
              <Link href="/product" className="hover:text-ink">
                Product
              </Link>
              <span aria-hidden="true">/</span>
              <span className="text-ink">{p.name}</span>
            </nav>
          </FadeIn>
          <div className="mt-10 grid items-center gap-12 lg:grid-cols-[1fr_1.1fr]">
            <div>
              <FadeIn trigger="mount" delay={0.2} y={6}>
                <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface-raised px-3 py-1.5 text-[12.5px] font-medium">
                  <Icon name={p.icon} className="h-4 w-4" />
                  {p.name}
                </span>
              </FadeIn>
              <RevealWords
                as="h1"
                text={p.tagline}
                className="text-display mt-6 max-w-[14ch] text-ink"
                delay={0.3}
              />
              <FadeIn trigger="mount" delay={0.9} y={8}>
                <p className="mt-6 max-w-lg text-[15.5px] leading-relaxed text-muted">
                  {p.description}
                </p>
              </FadeIn>
              <FadeIn trigger="mount" delay={1.05} y={8} className="mt-8 flex flex-wrap gap-2">
                <ButtonLink href="/sign-up">
                  Start free <Icon name="arrowRight" className="h-4 w-4" />
                </ButtonLink>
                <ButtonLink href="/product" variant="secondary">
                  All modules
                </ButtonLink>
              </FadeIn>
            </div>
            <FadeIn trigger="mount" delay={0.5} y={30}>
              <div
                className={cx(
                  "relative flex min-h-[460px] items-center justify-center overflow-hidden rounded-[28px] p-6 sm:p-10",
                  STAGE[p.tint],
                )}
              >
                <div className="relative w-full max-w-[440px]">
                  <ProductVisual k={p.heroVisual} />
                </div>
              </div>
            </FadeIn>
          </div>
        </Container>
      </section>

      <SectionShell>
        <SectionHeading
          title={["How it", "works"]}
          description={`Three steps from start to finish with ${p.name.toLowerCase()}.`}
        />
        <div className="mt-14">
          <ProductHowItWorks slug={p.slug} steps={p.steps} />
        </div>
      </SectionShell>

      <SectionShell>
        <SectionHeading
          title={["Everything", "it does"]}
          description="Built into the product from day one, not bolted on."
        />
        <div className="mt-12">
          <CapabilityBento items={p.capabilities} />
        </div>
      </SectionShell>

      <FeatureRow
        id="spotlight"
        icon={p.icon}
        title={p.name}
        lead={p.spotlight.title}
        points={[p.spotlight.body, ...p.spotlight.points]}
        visual={<ProductVisual k={p.spotlight.visual} />}
        tint={p.spotlight.tint}
        flip
      />

      <SafeguardBand title="Safeguards built in" items={p.safeguards} />

      <Faq items={p.faqs} title={["Questions about", p.name.toLowerCase()]} id="module-faq" />

      <SectionShell className="pt-0">
        <SectionHeading title={["Works with the", "rest of the product"]} />
        <div className="mt-10">
          <LinkTiles
            items={related.map((r) => ({
              href: `/product/${r.slug}`,
              icon: r.icon,
              title: r.name,
              body: r.tagline,
            }))}
          />
        </div>
      </SectionShell>

      <FinalCta />
    </>
  );
}

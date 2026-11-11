import type { Metadata } from "next";
import { FinalCta } from "@/components/marketing/final-cta";
import {
  CenteredHero,
  ChipLinks,
  FeatureRow,
  FlowDiagram,
  SectionShell,
} from "@/components/marketing/page-blocks";
import { ProductVisual } from "@/components/marketing/product-visuals";
import { SectionHeading } from "@/components/marketing/section-heading";
import { PRODUCTS } from "@/lib/content/products";

export const metadata: Metadata = {
  title: "Product",
  description:
    "Candidate management, interview preparation, a live interview copilot, evidence-based ratings and reports in one workspace.",
};

/** Product overview: centred hero, alternating module rows (each links to its page), flow. */
export default function ProductPage() {
  return (
    <>
      <CenteredHero
        label="Product"
        title="Everything around the interview, in one place"
        description="Six modules that work as one: from the first CV to the recorded decision, every step is structured, explainable and shared."
      >
        <ChipLinks
          items={PRODUCTS.map((p) => ({ href: `/product/${p.slug}`, label: p.name, icon: p.icon }))}
        />
      </CenteredHero>

      {PRODUCTS.map((p, i) => (
        <FeatureRow
          key={p.slug}
          id={p.slug}
          icon={p.icon}
          title={p.name}
          lead={p.tagline}
          points={p.capabilities.slice(0, 3).map((c) => `${c.title}: ${c.body}`)}
          visual={<ProductVisual k={p.heroVisual} />}
          tint={p.tint}
          flip={i % 2 === 1}
          href={`/product/${p.slug}`}
        />
      ))}

      <SectionShell>
        <SectionHeading
          align="center"
          title={["One flow,", "from CV to decision"]}
          description="Each module hands its work to the next, so nothing is retyped and every decision traces back to evidence."
        />
        <div className="mt-16">
          <FlowDiagram
            steps={PRODUCTS.map((p) => ({ icon: p.icon, label: p.name.split(" ")[0] ?? p.name }))}
          />
        </div>
      </SectionShell>

      <FinalCta />
    </>
  );
}

import type { Metadata } from "next";
import { AboutHeroVisual, BeliefCards } from "@/components/marketing/about-visuals";
import { FinalCta } from "@/components/marketing/final-cta";
import {
  ScrollStatement,
  SectionShell,
  SplitHero,
  Timeline,
} from "@/components/marketing/page-blocks";
import { SectionHeading } from "@/components/marketing/section-heading";
import { ButtonLink } from "@/components/ui";

export const metadata: Metadata = {
  title: "About",
  description: "Why we're building Kiviro, and the principles behind it.",
};

const ROADMAP = [
  {
    title: "Foundations",
    body: "Workspaces, roles and permissions, sign-in, invitations, audit log, and tenant isolation tested on every endpoint.",
    status: "done" as const,
  },
  {
    title: "Candidates & roles",
    body: "CV upload with checkable extraction, roles with rubrics, pipelines and stages.",
    status: "now" as const,
  },
  {
    title: "Interview preparation",
    body: "Briefings that map the CV to the role, and question plans for every competency.",
    status: "next" as const,
  },
  {
    title: "Live copilot & desktop app",
    body: "Consent-first capture, live suggestions and coverage tracking, on any call or in the room.",
    status: "next" as const,
  },
  {
    title: "Ratings, reports & selection",
    body: "Evidence-based ratings, approved reports and side-by-side comparison.",
    status: "next" as const,
  },
];

/**
 * About: a split hero with the moments we care about floating around the mark, a short
 * scroll-lit statement, the four beliefs each shown as real product UI, and the roadmap.
 */
export default function AboutPage() {
  return (
    <>
      <SplitHero
        label="About Kiviro"
        title="The interview copilot we wished we had"
        description="Interviews are where hiring decisions are made, yet most are run from memory and judged by gut feeling. Kiviro prepares, listens and gathers evidence, while people stay in charge."
        actions={
          <>
            <ButtonLink href="/sign-up">Try it free</ButtonLink>
            <ButtonLink href="/contact" variant="secondary">
              Talk to us
            </ButtonLink>
          </>
        }
        visual={<AboutHeroVisual />}
      />

      <section className="py-20 sm:py-28">
        <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
          <ScrollStatement
            text="Every candidate deserves a fair, well-prepared interview. Every hiring decision should be explainable."
            className="mx-auto max-w-[24ch] text-center text-[clamp(1.9rem,3.8vw,3.6rem)] leading-[1.1] font-medium tracking-[-0.04em] text-ink"
          />
        </div>
      </section>

      <SectionShell>
        <SectionHeading
          title={["What we", "believe"]}
          description="Four ideas shape every decision we make about the product."
        />
        <div className="mt-12">
          <BeliefCards />
        </div>
      </SectionShell>

      <SectionShell>
        <div className="rounded-[28px] border border-white/90 bg-white/70 p-6 backdrop-blur-xl sm:p-12">
          <div className="grid gap-12 lg:grid-cols-[1fr_1.4fr] lg:gap-20">
            <SectionHeading
              align="left"
              title={["Where we", "are today"]}
              description="We're in early access, building in the open with agencies and hiring teams. Foundations first, then each module."
            />
            <Timeline items={ROADMAP} />
          </div>
        </div>
      </SectionShell>

      <FinalCta
        title={["Help shape", "what we build"]}
        description="If you run interviews every week, we'd love your feedback during early access."
      />
    </>
  );
}

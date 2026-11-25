import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { DashboardShowcase } from "@/components/marketing/animated/solution-dashboards";
import { FinalCta } from "@/components/marketing/final-cta";
import { DiagonalGlow } from "@/components/motion/gradient-field";
import { SectionShell, SplitHero } from "@/components/marketing/page-blocks";
import { SectionHeading } from "@/components/marketing/section-heading";
import { FadeItem, Stagger } from "@/components/motion/reveal";
import { ButtonLink, cx } from "@/components/ui";
import { SOLUTIONS } from "@/lib/content/solutions";

export const metadata: Metadata = {
  title: "Solutions",
  description:
    "Kiviro for recruitment agencies, in-house HR teams, hiring managers and interviewers.",
};

const TILE: Record<string, string> = {
  warm: "bg-[radial-gradient(70%_80%_at_100%_100%,rgb(255_196_110/0.85),transparent_65%),linear-gradient(140deg,#fff8ee,#fdeee6)]",
  lilac:
    "bg-[radial-gradient(70%_80%_at_100%_100%,rgb(178_140_255/0.7),transparent_65%),linear-gradient(140deg,#f8f3ff,#fbeefa)]",
  mint: "bg-[radial-gradient(70%_80%_at_100%_100%,rgb(140_220_190/0.7),transparent_65%),linear-gradient(140deg,#f0fbf6,#eef3ff)]",
  blue: "bg-[radial-gradient(70%_80%_at_100%_100%,rgb(150_168_255/0.7),transparent_65%),linear-gradient(140deg,#f1f5ff,#f2f0ff)]",
  peach:
    "bg-[radial-gradient(70%_80%_at_100%_100%,rgb(255_128_196/0.6),transparent_65%),linear-gradient(140deg,#fff8e6,#ffeef4)]",
  rose: "bg-[radial-gradient(70%_80%_at_100%_100%,rgb(255_143_214/0.6),transparent_65%),linear-gradient(140deg,#fff0f7,#f3eeff)]",
};

/** Solutions overview: split hero with the audience list, then large audience tiles. */
export default function SolutionsPage() {
  return (
    <>
      <SplitHero
        label="Solutions"
        title="Built for everyone in the hiring loop"
        description="Recruiters, HR, hiring managers and interviewers each get what they need from the same evidence."
        actions={
          <>
            <ButtonLink href="/sign-up">Start free</ButtonLink>
            <ButtonLink href="/product" variant="secondary">
              See the product
            </ButtonLink>
          </>
        }
        visual={
          <ul className="divide-y divide-line overflow-hidden rounded-[24px] border border-line bg-surface-raised/80">
            {SOLUTIONS.map((s) => (
              <li key={s.slug}>
                <Link
                  href={`/solutions/${s.slug}`}
                  className="group flex items-center gap-4 px-6 py-5 transition-colors hover:bg-surface"
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-full border border-line text-ink transition-colors group-hover:border-transparent group-hover:bg-ink group-hover:text-white">
                    <Icon name={s.icon} />
                  </span>
                  <span className="flex-1">
                    <span className="block text-[15px] font-medium">{s.audience}</span>
                    <span className="block text-[13px] text-muted">{s.outcome}</span>
                  </span>
                  <Icon
                    name="arrowRight"
                    className="h-4 w-4 text-subtle transition-transform duration-300 group-hover:translate-x-1 group-hover:text-ink"
                  />
                </Link>
              </li>
            ))}
          </ul>
        }
      />

      <section className="relative py-20 sm:py-28">
        <DiagonalGlow />
        <SectionShell className="py-0">
          <SectionHeading
            align="center"
            title={["A dashboard for", "every role"]}
            description="Each person sees what they need from the same evidence. Switch between them."
          />
          <div className="mt-12">
            <DashboardShowcase
              items={SOLUTIONS.map((s) => ({ slug: s.slug, audience: s.audience, icon: s.icon }))}
            />
          </div>
        </SectionShell>
      </section>

      <SectionShell>
        <SectionHeading
          title={["Same evidence,", "different jobs"]}
          description="Pick your role to see how the product fits the way you work."
        />
        <Stagger className="mt-12 grid gap-5 md:grid-cols-2" stagger={0.1}>
          {SOLUTIONS.map((s) => (
            <FadeItem key={s.slug}>
              <Link
                href={`/solutions/${s.slug}`}
                className={cx(
                  "group relative flex min-h-[320px] flex-col justify-between overflow-hidden rounded-[28px] p-8 sm:p-10",
                  TILE[s.tint],
                )}
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/80 text-ink">
                  <Icon name={s.icon} />
                </span>
                <div>
                  <p className="text-[13px] font-medium text-ink/60">{s.audience}</p>
                  <p className="mt-2 max-w-[22ch] text-[clamp(1.4rem,2vw,1.8rem)] leading-tight font-medium tracking-[-0.03em] text-ink">
                    {s.title}
                  </p>
                  <span className="mt-6 inline-flex items-center gap-1.5 text-[14px] font-medium">
                    Explore
                    <Icon
                      name="arrowRight"
                      className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1"
                    />
                  </span>
                </div>
              </Link>
            </FadeItem>
          ))}
        </Stagger>
      </SectionShell>

      <FinalCta />
    </>
  );
}

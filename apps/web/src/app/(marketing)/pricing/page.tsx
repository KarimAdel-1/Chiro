import type { Metadata } from "next";
import { Icon } from "@/components/icons";
import { Faq } from "@/components/landing/faq";
import { FinalCta } from "@/components/marketing/final-cta";
import { CenteredHero, SectionShell } from "@/components/marketing/page-blocks";
import { SectionHeading } from "@/components/marketing/section-heading";
import { FadeIn, FadeItem, Stagger } from "@/components/motion/reveal";
import { ButtonLink, cx } from "@/components/ui";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Kiviro is free during early access. Plans for teams and agencies follow.",
};

const PLANS = [
  {
    name: "Early access",
    price: "Free",
    note: "Every feature, while we're in early access",
    cta: { href: "/sign-up", label: "Start free" },
    featured: true,
  },
  {
    name: "Team",
    price: "Coming soon",
    note: "For in-house HR and hiring teams",
    cta: { href: "/contact", label: "Join the waitlist" },
    featured: false,
  },
  {
    name: "Agency",
    price: "Let's talk",
    note: "For agencies interviewing for many clients",
    cta: { href: "/contact", label: "Contact us" },
    featured: false,
  },
];

type Cell = boolean | string;
const ROWS: { group: string; rows: { label: string; values: [Cell, Cell, Cell] }[] }[] = [
  {
    group: "Hiring workflow",
    rows: [
      { label: "Candidates, roles and pipelines", values: [true, true, true] },
      { label: "Interview preparation", values: [true, true, true] },
      { label: "Live copilot and desktop app", values: [true, true, true] },
      { label: "Evidence-based ratings and reports", values: [true, true, true] },
    ],
  },
  {
    group: "Teams",
    rows: [
      { label: "Workspace members", values: ["Unlimited", "Unlimited", "Unlimited"] },
      { label: "Custom rubrics and question banks", values: [true, true, true] },
      { label: "Client separation", values: [false, false, true] },
      { label: "Client-ready report sharing", values: [false, false, true] },
    ],
  },
  {
    group: "Security & support",
    rows: [
      { label: "Workspace isolation and audit log", values: [true, true, true] },
      { label: "Retention controls", values: [true, true, true] },
      { label: "Priority support", values: [false, true, true] },
      { label: "Onboarding help", values: ["Email", "Email", "Dedicated"] },
    ],
  },
];

const FAQS = [
  {
    q: "Is it really free?",
    a: "Yes. During early access every feature is free. We'll give plenty of notice before paid plans start.",
  },
  {
    q: "Will we keep our data when plans launch?",
    a: "Yes. Your workspace, data and history carry over, and early users keep favourable terms.",
  },
  {
    q: "Is there a limit on interviews?",
    a: "Not during early access. Paid plans will size usage to your hiring volume.",
  },
];

function CellValue({ v }: { v: Cell }) {
  if (v === true)
    return <Icon name="check" className="mx-auto h-4 w-4 text-ink" strokeWidth={2.2} />;
  if (v === false)
    return (
      <span className="mx-auto block h-px w-3 bg-line-strong">
        <span className="sr-only">Not included</span>
      </span>
    );
  return <span className="text-[13px] text-muted">{v}</span>;
}

/** Pricing: compact centred hero, plans, full comparison table, pricing FAQ. */
export default function PricingPage() {
  return (
    <>
      <CenteredHero
        label="Pricing"
        title="Free while we build it with you"
        description="Early-access workspaces get every feature at no cost. Paid plans come later, with plenty of notice."
      />

      <SectionShell className="pt-4">
        <Stagger className="grid gap-4 lg:grid-cols-3" stagger={0.12}>
          {PLANS.map((p) => (
            <FadeItem
              key={p.name}
              className={cx(
                "relative flex flex-col rounded-[24px] p-8",
                p.featured ? "bg-ink text-white" : "border border-line bg-surface-raised/80",
              )}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-medium">{p.name}</h2>
                {p.featured ? (
                  <span className="rounded-full bg-ink px-2.5 py-1 text-[11px] font-semibold text-white">
                    Available now
                  </span>
                ) : null}
              </div>
              <p className="mt-10 text-[2.8rem] leading-none font-medium tracking-[-0.045em]">
                {p.price}
              </p>
              <p className={cx("mt-3 text-[13.5px]", p.featured ? "text-white/70" : "text-muted")}>
                {p.note}
              </p>
              <ButtonLink
                href={p.cta.href}
                variant={p.featured ? "secondary" : "primary"}
                className="mt-10 w-full"
              >
                {p.cta.label}
              </ButtonLink>
            </FadeItem>
          ))}
        </Stagger>
      </SectionShell>

      <SectionShell>
        <SectionHeading title={["Compare", "plans"]} description="What's included in each plan." />
        <FadeIn className="mt-12 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left">
            <thead>
              <tr className="border-b border-ink">
                <th scope="col" className="w-[40%] py-4 text-[13px] font-medium text-subtle">
                  Feature
                </th>
                {PLANS.map((p) => (
                  <th key={p.name} scope="col" className="py-4 text-center text-[14px] font-medium">
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            {ROWS.map((g) => (
              <tbody key={g.group}>
                <tr>
                  <th
                    colSpan={4}
                    scope="colgroup"
                    className="pt-10 pb-3 text-[12px] font-medium tracking-[0.04em] text-subtle uppercase"
                  >
                    {g.group}
                  </th>
                </tr>
                {g.rows.map((r) => (
                  <tr key={r.label} className="border-b border-line">
                    <th scope="row" className="py-4 text-[14px] font-normal">
                      {r.label}
                    </th>
                    {r.values.map((v, i) => (
                      <td key={i} className="py-4 text-center">
                        <CellValue v={v} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </FadeIn>
      </SectionShell>

      <Faq items={FAQS} title={["Pricing", "questions"]} id="pricing-faq" />
      <FinalCta />
    </>
  );
}

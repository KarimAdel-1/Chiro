import type { Metadata } from "next";
import Link from "next/link";
import { FaqList, LANDING_FAQS, type FaqItem } from "@/components/landing/faq";
import { FinalCta } from "@/components/marketing/final-cta";
import { CenteredHero } from "@/components/marketing/page-blocks";
import { FadeIn, RevealLines } from "@/components/motion/reveal";
import { Container } from "@/components/ui";

export const metadata: Metadata = {
  title: "FAQ",
  description: "Answers about the product, privacy and security, and early access.",
};

const GROUPS: { id: string; title: string; items: FaqItem[] }[] = [
  { id: "general", title: "General", items: LANDING_FAQS },
  {
    id: "product",
    title: "Product",
    items: [
      {
        q: "Does it work for in-person interviews?",
        a: "Yes. The desktop app records with the laptop's microphone in the room, with the same consent step.",
      },
      {
        q: "Can we use our own rubrics and questions?",
        a: "Yes. Roles carry your competencies and level descriptions, and plans draw on your question bank first.",
      },
      {
        q: "How long does preparation take?",
        a: "Minutes. The briefing and plan are ready as soon as the CV and role are in place.",
      },
      {
        q: "Which video tools does it work with?",
        a: "Any: Teams, Zoom, Meet, Webex and others. It captures audio on the interviewer's computer; no bot joins.",
      },
    ],
  },
  {
    id: "privacy",
    title: "Privacy & security",
    items: [
      {
        q: "Is candidate data used to train AI?",
        a: "No. Candidate data is never used to train models, ours or anyone else's.",
      },
      {
        q: "How long are recordings kept?",
        a: "As long as your workspace's retention setting says; then they're deleted automatically.",
      },
      {
        q: "Can other customers see our data?",
        a: "No. Every workspace is isolated in three layers, and automated tests try to break that on every endpoint.",
      },
      {
        q: "Who can see an interview?",
        a: "Members of your workspace with access to that role. Interviewers only see their own interviews.",
      },
    ],
  },
  {
    id: "pricing",
    title: "Pricing & early access",
    items: [
      {
        q: "Is it really free?",
        a: "Yes, during early access every feature is free. We'll give plenty of notice before paid plans start.",
      },
      {
        q: "What happens to early-access workspaces later?",
        a: "You keep your data and favourable terms when plans launch.",
      },
      {
        q: "Do you offer agency plans?",
        a: "Yes, agency plans with client separation are coming. Talk to us to join the waitlist.",
      },
    ],
  },
];

/** FAQ: grouped questions with a sticky topic menu. */
export default function FaqPage() {
  return (
    <>
      <CenteredHero
        label="Resources"
        title="Frequently asked questions"
        description="Everything about the product, privacy and early access. Can't find an answer? Talk to us."
      />
      <Container className="grid gap-10 pb-10 lg:grid-cols-[220px_1fr]">
        <nav aria-label="FAQ topics" className="lg:sticky lg:top-24 lg:self-start">
          <ul className="flex flex-wrap gap-2 lg:flex-col lg:gap-1">
            {GROUPS.map((g) => (
              <li key={g.id}>
                <Link
                  href={`#${g.id}`}
                  className="block rounded-full border border-line px-3.5 py-1.5 text-[13.5px] text-muted transition-colors hover:border-ink hover:text-ink lg:rounded-xl lg:border-transparent lg:px-3 lg:py-2"
                >
                  {g.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="space-y-16 pb-16">
          {GROUPS.map((g) => (
            <section key={g.id} id={g.id} className="scroll-mt-28">
              <RevealLines
                lines={[g.title]}
                className="text-[22px] font-medium tracking-[-0.03em]"
              />
              <FadeIn className="mt-5">
                <FaqList items={g.items} openFirst={false} />
              </FadeIn>
            </section>
          ))}
        </div>
      </Container>
      <FinalCta />
    </>
  );
}

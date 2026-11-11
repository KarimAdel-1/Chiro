import type { Metadata } from "next";
import { FaqList } from "@/components/landing/faq";
import { ActionRows, SectionShell } from "@/components/marketing/page-blocks";
import { SectionHeading } from "@/components/marketing/section-heading";
import { DiagonalGlow } from "@/components/motion/gradient-field";
import { FadeIn, RevealWords } from "@/components/motion/reveal";
import { Container } from "@/components/ui";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "Contact",
  description: "Get in touch about early access, agency plans, security or partnerships.",
};

/** Contact: big statement left, action rows right; a short FAQ below. */
export default function ContactPage() {
  const mail = site.contactEmail;
  const rows = [
    {
      icon: "spark" as const,
      title: "Join early access",
      body: "Create a free workspace and start running structured interviews today.",
      href: "/sign-up",
      cta: "Create workspace",
    },
    {
      icon: "team" as const,
      title: "Agencies and larger teams",
      body: "Client separation, onboarding help and the agency plan waitlist.",
      href: mail ? `mailto:${mail}?subject=Agency%20plan` : "/sign-up",
      cta: mail ? "Email us" : "Get started",
    },
    {
      icon: "shield" as const,
      title: "Security and privacy",
      body: "Questions about data handling, or a vulnerability to report privately.",
      href: mail ? `mailto:${mail}?subject=Security` : "/security",
      cta: mail ? "Email security" : "Read security",
    },
    {
      icon: "quote" as const,
      title: "Everything else",
      body: "Read the answers to common questions first; it's often faster.",
      href: "/faq",
      cta: "Read the FAQ",
    },
  ];

  return (
    <>
      <section className="relative overflow-hidden pt-14 pb-20 sm:pt-20 sm:pb-28">
        <DiagonalGlow className="opacity-60" />
        <Container className="grid gap-14 lg:grid-cols-[1fr_1.2fr] lg:gap-20">
          <div>
            <FadeIn trigger="mount" delay={0.1} y={6}>
              <p className="text-[11px] font-medium tracking-[0.04em] text-ink/70 uppercase">
                Contact
              </p>
            </FadeIn>
            <RevealWords
              as="h1"
              text="Let's talk about your interviews"
              className="text-display mt-5 max-w-[12ch] text-ink"
              delay={0.25}
            />
            <FadeIn trigger="mount" delay={0.9} y={8}>
              <p className="mt-6 max-w-md text-[15.5px] leading-relaxed text-muted">
                We read every message and usually reply within two working days.
                {mail ? (
                  <>
                    {" "}
                    Or write to{" "}
                    <a
                      href={`mailto:${mail}`}
                      className="font-medium text-ink underline underline-offset-4"
                    >
                      {mail}
                    </a>
                    .
                  </>
                ) : null}
              </p>
            </FadeIn>
          </div>
          <FadeIn trigger="mount" delay={0.6} y={24} className="lg:pt-6">
            <ActionRows rows={rows} />
          </FadeIn>
        </Container>
      </section>

      <SectionShell className="pt-0">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.4fr]">
          <SectionHeading align="left" title={["Before you", "write"]} />
          <FadeIn>
            <FaqList
              items={[
                {
                  q: "Is there a demo?",
                  a: "Create a free workspace; early-access workspaces get a direct line to the team for a walkthrough.",
                },
                {
                  q: "Can we try it on real interviews?",
                  a: "Yes, with candidate consent. The consent step is built into the desktop app.",
                },
                {
                  q: "Which languages do you support?",
                  a: "English first during early access. Tell us which languages you hire in.",
                },
              ]}
            />
          </FadeIn>
        </div>
      </SectionShell>
    </>
  );
}

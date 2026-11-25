import { DotsField } from "../motion/dots-field";
import { FadeIn, RevealLines } from "../motion/reveal";
import { ButtonLink, Container } from "../ui";

/**
 * Closing call to action, shared by every public page: a frosted card filled with an interactive
 * dot grid that lights up in the Kiviro colours around the pointer; the message sits in a gap in
 * the middle.
 */
export function FinalCta({
  title = ["Run your next interview", "with a copilot"],
  description = "Create a workspace, invite your team and set up your first role. Free during early access.",
}: {
  title?: string[];
  description?: string;
}) {
  return (
    <section className="pb-20 sm:pb-28">
      <Container>
        <DotsField
          className="flex min-h-[600px] items-center justify-center overflow-hidden rounded-[28px] border border-white/90 bg-white/70 px-6 py-36 backdrop-blur-xl sm:min-h-[540px] sm:py-24"
          contentClassName="relative mx-auto flex max-w-xl flex-col items-center px-2 text-center"
        >
          <RevealLines lines={title} className="text-title text-ink" />
          <FadeIn delay={0.25} y={10}>
            <p className="mt-4 max-w-md text-[14px] leading-relaxed text-muted">{description}</p>
          </FadeIn>
          <FadeIn delay={0.35} y={10} className="mt-7 flex flex-wrap justify-center gap-2">
            <ButtonLink href="/sign-up">Create your workspace</ButtonLink>
            <ButtonLink href="/contact" variant="secondary">
              Talk to us
            </ButtonLink>
          </FadeIn>
        </DotsField>
      </Container>
    </section>
  );
}

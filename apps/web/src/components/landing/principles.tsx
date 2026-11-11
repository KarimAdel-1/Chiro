import { Icon, type IconName } from "../icons";
import { FadeItem, Stagger } from "../motion/reveal";
import { ButtonLink, Container } from "../ui";
import { SectionHeading } from "../marketing/section-heading";

const PRINCIPLES: { icon: IconName; title: string; body: string }[] = [
  {
    icon: "shield",
    title: "Consent first",
    body: "Nothing is recorded or transcribed until the candidate has been informed and consent is recorded.",
  },
  {
    icon: "filter",
    title: "Job-related only",
    body: "Suggestions are screened for protected topics such as age, health, family or religion, and blocked if in doubt.",
  },
  {
    icon: "check",
    title: "People decide",
    body: "The AI proposes; your interviewers decide. Nothing is approved or sent without a person.",
  },
  {
    icon: "lock",
    title: "Your data stays yours",
    body: "Each workspace is isolated at the database level. Candidate data is never used to train models.",
  },
];

export function Principles() {
  return (
    <section className="py-24 sm:py-32">
      <Container>
        <SectionHeading
          title={["Fair by design,", "safe by default"]}
          description="Interviews hold some of the most sensitive data there is. We built the safeguards first, then the features."
          action={
            <ButtonLink href="/security" variant="secondary" size="sm">
              Security & privacy
            </ButtonLink>
          }
        />
        <Stagger className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4" stagger={0.1}>
          {PRINCIPLES.map((p) => (
            <FadeItem
              key={p.title}
              className="group rounded-[22px] border border-line bg-surface-raised/80 p-6 transition-transform duration-500 hover:-translate-y-1"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface text-ink transition-colors duration-500 group-hover:bg-ink group-hover:text-white">
                <Icon name={p.icon} />
              </span>
              <h3 className="mt-5 text-[15px] font-medium tracking-[-0.02em]">{p.title}</h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{p.body}</p>
            </FadeItem>
          ))}
        </Stagger>
      </Container>
    </section>
  );
}

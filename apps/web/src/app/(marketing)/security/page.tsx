import type { Metadata } from "next";
import { Icon } from "@/components/icons";
import { FinalCta } from "@/components/marketing/final-cta";
import {
  IsolationLayers,
  StatementRows,
  SafeguardBand,
  SectionShell,
  SplitHero,
} from "@/components/marketing/page-blocks";
import { SectionHeading } from "@/components/marketing/section-heading";
import { FadeIn, FadeItem, Stagger } from "@/components/motion/reveal";
import { ButtonLink } from "@/components/ui";

export const metadata: Metadata = {
  title: "Security & privacy",
  description:
    "How Kiviro protects candidate data: consent, tenant isolation, encryption, short-lived access and people-in-the-loop decisions.",
};

const COMMITMENTS = [
  {
    title: "Consent before anything is captured",
    body: "Recording and transcription start only after the interviewer confirms the candidate was informed and agreed. The consent is stored with the interview.",
  },
  {
    title: "Job-related questions only",
    body: "Suggestions and report text are screened for protected characteristics (age, health, family, religion, nationality and more) and for questions that aren't job-related.",
  },
  {
    title: "People make the decisions",
    body: "Ratings are proposals with quoted evidence. A person confirms every one, and approved reports are versioned, never silently changed.",
  },
  {
    title: "No inferences about people",
    body: "No personality, emotion or protected-trait inference from voice, face or writing. Ever.",
  },
  {
    title: "Your data stays yours",
    body: "Candidate data is never used to train AI models. Recordings follow your retention period and are deleted automatically.",
  },
];

const FLOW = [
  {
    icon: "spark" as const,
    title: "Suggestion drafted",
    body: "From the CV, role and conversation",
  },
  {
    icon: "filter" as const,
    title: "Safety checks",
    body: "Protected topics, job relevance, injection",
  },
  { icon: "check" as const, title: "Shown to interviewer", body: "Only if every check passes" },
  { icon: "close" as const, title: "Blocked", body: "If a check fails or can't run" },
];

const DATA = [
  {
    what: "Interview recordings",
    where: "Private storage, encrypted",
    access: "Interview team",
    kept: "Your retention period",
  },
  {
    what: "Transcripts",
    where: "Workspace database",
    access: "Interview team",
    kept: "Your retention period",
  },
  {
    what: "CVs and profiles",
    where: "Private storage + database",
    access: "Role's hiring team",
    kept: "Until deleted",
  },
  {
    what: "Reports",
    where: "Workspace database, versioned",
    access: "Hiring team, shared links",
    kept: "Until deleted",
  },
  {
    what: "Application logs",
    where: "Our servers",
    access: "Operators only",
    kept: "No content, ever",
  },
];

/** Security: split hero with the isolation diagram, commitments, fail-closed flow, data table. */
export default function SecurityPage() {
  return (
    <>
      <SplitHero
        label="Security & privacy"
        title="Designed for the most sensitive part of hiring"
        description="Interviews hold personal information about people who haven't chosen to be your customers. These safeguards come first; the features come second."
        actions={
          <>
            <ButtonLink href="/contact">Ask a security question</ButtonLink>
            <ButtonLink href="/privacy" variant="secondary">
              Privacy policy
            </ButtonLink>
          </>
        }
        visual={<IsolationLayers />}
      />

      <SectionShell>
        <SectionHeading
          title={["Five commitments", "built into the product"]}
          description="Each one is enforced in code and covered by automated tests."
        />
        <div className="mt-12">
          <StatementRows rows={COMMITMENTS} />
        </div>
      </SectionShell>

      <SectionShell>
        <SectionHeading
          title={["We fail", "closed"]}
          description="If a safety check errors or times out, the suggestion is dropped. Your planned questions stay available."
        />
        <Stagger className="mt-12 grid gap-3 md:grid-cols-4" stagger={0.12}>
          {FLOW.map((f, i) => (
            <FadeItem
              key={f.title}
              className={
                i === 3
                  ? "rounded-[22px] border border-danger/20 bg-danger-soft p-6"
                  : i === 2
                    ? "rounded-[22px] border border-success/20 bg-success-soft p-6"
                    : "rounded-[22px] border border-line bg-surface-raised/80 p-6"
              }
            >
              <Icon name={f.icon} className="h-5 w-5" />
              <p className="mt-4 text-[15px] font-medium">{f.title}</p>
              <p className="mt-1 text-[13px] text-muted">{f.body}</p>
            </FadeItem>
          ))}
        </Stagger>
      </SectionShell>

      <SectionShell>
        <SectionHeading
          title={["Where your", "data lives"]}
          description="Files are private and reachable only through short-lived links issued after a permission check."
        />
        <FadeIn className="mt-12 overflow-x-auto rounded-[22px] border border-line">
          <table className="w-full min-w-[640px] text-left text-[14px]">
            <thead className="bg-surface-raised/80 text-[12px] text-subtle">
              <tr>
                {["Data", "Where", "Who can access", "Kept for"].map((h) => (
                  <th key={h} scope="col" className="px-6 py-4 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {DATA.map((d) => (
                <tr key={d.what}>
                  <th scope="row" className="px-6 py-4 font-medium">
                    {d.what}
                  </th>
                  <td className="px-6 py-4 text-muted">{d.where}</td>
                  <td className="px-6 py-4 text-muted">{d.access}</td>
                  <td className="px-6 py-4 text-muted">{d.kept}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </FadeIn>
      </SectionShell>

      <SafeguardBand
        title="Isolation you can test"
        items={[
          "Every workspace is isolated by API checks, workspace-scoped data access and database row-level security",
          "Automated tests try to read and change other workspaces' data on every endpoint, and must fail",
          "Sensitive actions are recorded in an append-only audit log",
          "Found a vulnerability? Report it privately through the contact page",
        ]}
      />

      <FinalCta />
    </>
  );
}

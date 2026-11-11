import type { IconName } from "@/components/icons";
import type { Tint } from "@/components/marketing/page-blocks";
import type { VisualKey } from "./products";

/** Audience pages (/solutions/[slug]). */

export type Solution = {
  slug: string;
  icon: IconName;
  audience: string;
  title: string;
  description: string;
  visual: VisualKey;
  tint: Tint;
  challenges: { problem: string; answer: string }[];
  /** Each stage shows a live product screen: a module scene (see components/marketing/animated/scenes). */
  workflow: { title: string; body: string; scene: { slug: string; step: number } }[];
  modules: string[];
  outcome: string;
};

export const SOLUTIONS: Solution[] = [
  {
    slug: "agencies",
    icon: "team",
    audience: "Recruitment agencies",
    title: "One consistent interview process across every client",
    description:
      "Run structured interviews for many clients at once, keep each client's knowledge separate, and send reports clients can trust.",
    visual: "chips",
    tint: "warm",
    challenges: [
      {
        problem: "Every consultant interviews differently",
        answer: "Shared rubrics and question plans make interviews comparable across your team.",
      },
      {
        problem: "Client requirements get lost between calls",
        answer:
          "Each role carries the client's requirements and knowledge, kept separate from other clients.",
      },
      {
        problem: "Write-ups take hours after every interview",
        answer: "Structured reports are drafted from confirmed evidence, ready to edit and send.",
      },
      {
        problem: 'Clients ask "why this candidate?"',
        answer:
          "Every rating cites what the candidate said, so recommendations are easy to explain.",
      },
    ],
    workflow: [
      {
        title: "Brief",
        body: "Capture the client's role, must-haves and interview guidelines.",
        scene: { slug: "candidates", step: 0 },
      },
      {
        title: "Interview",
        body: "Consultants run structured interviews with the copilot.",
        scene: { slug: "copilot", step: 1 },
      },
      {
        title: "Report",
        body: "Approve evidence-backed reports and share them with the client.",
        scene: { slug: "reports", step: 1 },
      },
    ],
    modules: ["candidates", "copilot", "reports"],
    outcome: "Faster shortlists your clients trust",
  },
  {
    slug: "hr-teams",
    icon: "roles",
    audience: "In-house HR teams",
    title: "Structured hiring across the whole company",
    description:
      "Give every hiring team the same fair, structured process, without adding admin for HR.",
    visual: "plan",
    tint: "lilac",
    challenges: [
      {
        problem: "Each department hires its own way",
        answer: "Company-wide rubrics and plans keep interviews consistent and fair.",
      },
      {
        problem: "Interviewers aren't trained to probe",
        answer: "Briefings and live suggestions help every interviewer ask good follow-ups.",
      },
      {
        problem: "Decisions are hard to audit",
        answer: "Evidence, approvals and decisions are recorded in one place.",
      },
      {
        problem: "Candidate data is scattered",
        answer: "One secure workspace with role-based access and retention rules.",
      },
    ],
    workflow: [
      {
        title: "Set the standard",
        body: "Define rubrics and question banks once.",
        scene: { slug: "preparation", step: 1 },
      },
      {
        title: "Support interviewers",
        body: "Preparation and the copilot for every interview.",
        scene: { slug: "copilot", step: 2 },
      },
      {
        title: "Decide fairly",
        body: "Compare on the same rubric and record decisions.",
        scene: { slug: "reports", step: 2 },
      },
    ],
    modules: ["preparation", "ratings", "reports"],
    outcome: "Consistent, auditable hiring",
  },
  {
    slug: "hiring-managers",
    icon: "check",
    audience: "Hiring managers",
    title: "Clear evidence for every hiring decision",
    description:
      "See what each candidate actually said against the requirements you care about, and decide with confidence.",
    visual: "decide",
    tint: "mint",
    challenges: [
      {
        problem: 'Feedback is vague: "seemed strong"',
        answer: "Ratings come with quotes, so you see the evidence behind every level.",
      },
      {
        problem: "Comparing candidates is apples to oranges",
        answer: "Side-by-side comparison on the same rubric, with gaps shown.",
      },
      {
        problem: "Too many debrief meetings",
        answer: "Approved reports give everyone the same picture before you meet.",
      },
      {
        problem: "Hard to explain a decision later",
        answer: "Decisions are recorded with their reasons.",
      },
    ],
    workflow: [
      {
        title: "Define the role",
        body: "Agree the must-haves and the rubric with HR.",
        scene: { slug: "candidates", step: 0 },
      },
      {
        title: "Review evidence",
        body: "Read reports with quotes for every competency.",
        scene: { slug: "ratings", step: 1 },
      },
      {
        title: "Decide",
        body: "Compare, decide and record why.",
        scene: { slug: "reports", step: 2 },
      },
    ],
    modules: ["ratings", "reports", "candidates"],
    outcome: "Confident, explainable decisions",
  },
  {
    slug: "interviewers",
    icon: "mic",
    audience: "Interviewers",
    title: "Be present in the interview; we take the notes",
    description:
      "Prepare in minutes, get the next best question while you talk, and finish your assessment with the evidence already gathered.",
    visual: "interview",
    tint: "blue",
    challenges: [
      {
        problem: "Typing notes means not listening",
        answer: "The conversation is captured, with consent, so you can focus on the person.",
      },
      {
        problem: "Running out of good follow-ups",
        answer: "The copilot suggests follow-ups grounded in what was just said.",
      },
      {
        problem: "Forgetting a competency",
        answer: "Coverage tracking shows what's still missing before time runs out.",
      },
      {
        problem: "Assessments take ages",
        answer: "Proposed ratings with quotes are ready for you to confirm.",
      },
    ],
    workflow: [
      {
        title: "Prepare",
        body: "Read the briefing and plan in minutes.",
        scene: { slug: "preparation", step: 0 },
      },
      {
        title: "Interview",
        body: "Talk; the copilot listens and suggests.",
        scene: { slug: "desktop-app", step: 1 },
      },
      {
        title: "Assess",
        body: "Confirm ratings backed by quotes.",
        scene: { slug: "ratings", step: 2 },
      },
    ],
    modules: ["preparation", "copilot", "desktop-app"],
    outcome: "Better interviews in less time",
  },
];

export function getSolution(slug: string): Solution | undefined {
  return SOLUTIONS.find((s) => s.slug === slug);
}

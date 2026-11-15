/**
 * Synthetic interviews and one seeded interview plan for the Northwind demo (spec 05 task 12.1).
 * Every person and company is fictional. The plan is hand-written, stored with
 * `generation.origin = 'seed'` and items with `origin = 'seed'` (labelled "Seeded", never "AI
 * draft"), and every item cites real rows: the role's requirements and rubric competencies, and
 * facts of a seeded CV profile whose spans point into the seeded CV text. The seed script runs it
 * through the planner's own validator, so a source that doesn't resolve fails the seed.
 */
import type { AnchorLevel } from "@ii/shared";
import type { CoverageLevel, PlanQuestionKind } from "@ii/validation";

/* ------------------------------------------------------------------------------ the CV */

/** Maya Okafor's synthetic CV, one line per entry (ASCII only: it's also rendered as a PDF). */
export const MAYA_CV_LINES = [
  "Maya Okafor",
  "Frontend Engineer at Lumen Health",
  "Seven years building patient-facing web apps with React and TypeScript.",
  "",
  "Experience",
  "Lumen Health - Frontend Engineer, 2022 - present",
  "Led the TypeScript migration of a 220k-line React codebase.",
  "Owns accessibility for the shared design system (WCAG 2.2 AA), used by four teams.",
  "Parcelly - Web Developer, 2019 - 2022",
  "Built the customer tracking app used by 1.2M monthly users.",
  "Introduced visual regression testing in CI.",
  "",
  "Skills",
  "React, TypeScript, Accessibility, Testing, Design systems",
] as const;

export const MAYA_EMAIL = "maya.okafor@example.com";
export const MAYA_CV_FILE = "maya-okafor-cv.pdf";

/**
 * A profile fact located in the CV: `line` is the index in `MAYA_CV_LINES`; the quote is `text`
 * unless given, and is searched for in that line only (so "Lumen Health" in the experience line
 * isn't matched in the headline).
 */
export type SeedFact = { id: string; text: string; line: number; quote?: string };

export const MAYA_FACTS = {
  headline: { id: "f_mayaheadline", text: "Frontend Engineer at Lumen Health", line: 1 },
  summary: {
    id: "f_mayasummary",
    text: "Seven years building patient-facing web apps with React and TypeScript.",
    line: 2,
  },
  skills: [
    { id: "f_mayaskillreact", text: "React", line: 13 },
    { id: "f_mayaskillts", text: "TypeScript", line: 13 },
    { id: "f_mayaskilla11y", text: "Accessibility", line: 13 },
    { id: "f_mayaskilltest", text: "Testing", line: 13 },
    { id: "f_mayaskillds", text: "Design systems", line: 13 },
  ],
  lumen: {
    company: { id: "f_mayalumenco", text: "Lumen Health", line: 5 },
    title: { id: "f_mayalumentitle", text: "Frontend Engineer", line: 5 },
    migration: {
      id: "f_mayalumenmigration",
      text: "Led the TypeScript migration of a 220k-line React codebase.",
      line: 6,
    },
    a11y: {
      id: "f_mayalumena11y",
      text: "Owns accessibility for the shared design system (WCAG 2.2 AA), used by four teams.",
      line: 7,
    },
  },
  parcelly: {
    company: { id: "f_mayaparcellyco", text: "Parcelly", line: 8 },
    title: { id: "f_mayaparcellytitle", text: "Web Developer", line: 8 },
    tracking: {
      id: "f_mayaparcellyapp",
      text: "Built the customer tracking app used by 1.2M monthly users.",
      line: 9,
    },
    visual: {
      id: "f_mayaparcellyvisual",
      text: "Introduced visual regression testing in CI.",
      line: 10,
    },
  },
  claims: {
    migration: {
      id: "f_mayaclaimmigration",
      text: "Led the TypeScript migration of a 220k-line React codebase.",
      line: 6,
    },
    tracking: {
      id: "f_mayaclaimusers",
      text: "Built the customer tracking app used by 1.2M monthly users.",
      line: 9,
    },
    a11y: {
      id: "f_mayaclaima11y",
      text: "Owns accessibility for the shared design system (WCAG 2.2 AA), used by four teams.",
      line: 7,
    },
  },
} satisfies Record<string, unknown>;

/* ---------------------------------------------------------------------------- interviews */

/**
 * The seeded interviews. Times are relative to the first seed run (UTC). `interviewers` name
 * seeded members by role. Each application gets at most one seeded interview of its round, so
 * a second run adds nothing.
 */
export type SeedInterview = {
  candidateEmail: string;
  roundType: "screening" | "technical" | "behavioural" | "final";
  inDays: number;
  hourUtc: number;
  minuteUtc?: number;
  interviewers: ("owner" | "interviewer")[];
  note?: string;
  cancelled?: boolean;
  /** The one seeded plan (task 12.1). */
  seededPlan?: boolean;
};

export const SEED_INTERVIEWS: SeedInterview[] = [
  {
    candidateEmail: MAYA_EMAIL,
    roundType: "technical",
    inDays: 1,
    hourUtc: 9,
    interviewers: ["owner", "interviewer"],
    note: "Focus on the TypeScript migration and how the design system is run.",
    seededPlan: true,
  },
  {
    candidateEmail: "priya.nair@example.com",
    roundType: "screening",
    inDays: 2,
    hourUtc: 13,
    interviewers: ["owner"],
  },
  {
    candidateEmail: "lena.fischer@example.com",
    roundType: "behavioural",
    inDays: 4,
    hourUtc: 8,
    minuteUtc: 30,
    interviewers: ["owner", "interviewer"],
  },
  {
    candidateEmail: "amara.diallo@example.com",
    roundType: "screening",
    inDays: 3,
    hourUtc: 14,
    interviewers: ["owner"],
    note: "The candidate asked to move this round; it will be rescheduled.",
    cancelled: true,
  },
];

/* ---------------------------------------------------------------------------- the plan */

/** A source by name: a CV fact (by ID, optional sub-quote), a requirement (by text), a competency. */
export type SeedSource =
  | { cv: string; quote?: string }
  | { requirement: string }
  | { competency: string; anchor?: AnchorLevel };

export type SeedCoverage = {
  requirement: string;
  level: CoverageLevel;
  note: string;
  cv: SeedSource[];
};

export type SeedQuestion = {
  question: string;
  why: string;
  kind: PlanQuestionKind;
  target: { requirement: string } | { competency: string };
  priority: 1 | 2 | 3;
  sources: SeedSource[];
  keyPoints: { text: string; sources: SeedSource[] }[];
};

const F = MAYA_FACTS;

/** CV coverage for the Senior Frontend Engineer role. Requirements left out read `none`. */
export const MAYA_COVERAGE: SeedCoverage[] = [
  {
    requirement: "React",
    level: "strong",
    note: "Seven years of React web apps, including leading a large React codebase migration.",
    cv: [{ cv: F.summary.id }, { cv: F.lumen.migration.id }],
  },
  {
    requirement: "TypeScript",
    level: "strong",
    note: "Led the TypeScript migration of a 220k-line React codebase.",
    cv: [{ cv: F.lumen.migration.id }],
  },
  {
    requirement: "Accessibility",
    level: "strong",
    note: "Owns accessibility for a shared design system, to WCAG 2.2 AA.",
    cv: [{ cv: F.lumen.a11y.id }],
  },
  {
    requirement: "Testing",
    level: "partial",
    note: "Visual regression testing in CI; unit and end-to-end testing aren't described.",
    cv: [{ cv: F.parcelly.visual.id }],
  },
  {
    requirement: "Design systems",
    level: "strong",
    note: "Runs accessibility for a design system that four teams use.",
    cv: [{ cv: F.lumen.a11y.id }],
  },
  {
    requirement: "CI/CD",
    level: "partial",
    note: "Added visual regression tests to CI; no pipeline or deployment work is described.",
    cv: [{ cv: F.parcelly.visual.id }],
  },
];

export const MAYA_CLAIMS: { factId: string; reason: string }[] = [
  {
    factId: F.claims.migration.id,
    reason: "A large migration claimed as led; ask which decisions were their own.",
  },
  {
    factId: F.claims.tracking.id,
    reason: "A scale figure worth checking: their part in building and running the app.",
  },
  {
    factId: F.claims.a11y.id,
    reason: "Ownership of a shared programme; ask how WCAG 2.2 AA conformance was checked.",
  },
];

const req = (requirement: string): SeedSource => ({ requirement });

export const MAYA_QUESTIONS: SeedQuestion[] = [
  {
    question:
      "Walk me through the TypeScript migration at Lumen Health. How did you sequence it, and which strictness settings did you choose?",
    why: "Checks the CV's migration claim and depth in TypeScript.",
    kind: "technical",
    target: { requirement: "TypeScript" },
    priority: 1,
    sources: [{ cv: F.claims.migration.id }, req("TypeScript")],
    keyPoints: [
      {
        text: "Migrated step by step, module by module, rather than in one big change",
        sources: [req("TypeScript")],
      },
      {
        text: "Explains a strictness setting they chose and what it cost",
        sources: [req("TypeScript")],
      },
      {
        text: "Describes how type errors were kept from blocking releases",
        sources: [req("TypeScript")],
      },
    ],
  },
  {
    question:
      "How do you check that the design system meets WCAG 2.2 AA, and what happens when a component fails?",
    why: "Tests the accessibility ownership the CV describes.",
    kind: "technical",
    target: { requirement: "Accessibility" },
    priority: 1,
    sources: [{ cv: F.lumen.a11y.id }, req("Accessibility")],
    keyPoints: [
      {
        text: "Combines automated checks with manual testing, including a screen reader",
        sources: [req("Accessibility")],
      },
      {
        text: "Covers keyboard use and visible focus, not only colour contrast",
        sources: [req("Accessibility")],
      },
      {
        text: "Has a clear way to fix or block a failing component",
        sources: [req("Accessibility")],
      },
    ],
  },
  {
    question:
      "This role uses Next.js. Tell me about a page you rendered on the server and why that was the right choice.",
    why: "Next.js is a must-have the CV doesn't mention.",
    kind: "technical",
    target: { requirement: "Next.js" },
    priority: 1,
    sources: [req("Next.js")],
    keyPoints: [
      {
        text: "Says when server rendering beats rendering in the browser",
        sources: [req("Next.js")],
      },
      { text: "Explains how data was fetched and cached for the page", sources: [req("Next.js")] },
      {
        text: "Names how the result was measured, such as load time",
        sources: [req("Next.js")],
      },
    ],
  },
  {
    question:
      "Beyond visual regression tests, how do you decide what to cover with unit, integration and end-to-end tests?",
    why: "The CV shows visual regression testing only.",
    kind: "technical",
    target: { requirement: "Testing" },
    priority: 1,
    sources: [{ cv: F.parcelly.visual.id }, req("Testing")],
    keyPoints: [
      { text: "Puts most logic under fast unit tests", sources: [req("Testing")] },
      {
        text: "Uses integration or end-to-end tests for the main user journeys",
        sources: [req("Testing")],
      },
      { text: "Explains how flaky tests are found and fixed", sources: [req("Testing")] },
    ],
  },
  {
    question:
      "Four teams use your design system. Describe a time a team needed something it didn't support. What did you do?",
    why: "Shows how the design system is run with the teams that use it.",
    kind: "behavioural",
    target: { requirement: "Design systems" },
    priority: 2,
    sources: [{ cv: F.lumen.a11y.id, quote: "used by four teams" }, req("Design systems")],
    keyPoints: [
      {
        text: "Talked to the team to understand the need first",
        sources: [req("Design systems")],
      },
      {
        text: "Weighed a shared component against a local one-off",
        sources: [req("Design systems")],
      },
      {
        text: "Kept the system consistent and recorded the decision",
        sources: [req("Design systems")],
      },
    ],
  },
  {
    question:
      "Tell me about a technical trade-off you explained to someone outside engineering. How did you make it clear?",
    why: "The rubric rates communication; this asks for a concrete example.",
    kind: "behavioural",
    target: { competency: "Communication" },
    priority: 2,
    sources: [{ competency: "Communication" }],
    keyPoints: [
      {
        text: "Gives a concrete example from their own work",
        sources: [{ competency: "Communication", anchor: "meets" }],
      },
      {
        text: "States the options and why one was chosen",
        sources: [{ competency: "Communication", anchor: "meets" }],
      },
      {
        text: "Adapts the explanation to what the listener already knows",
        sources: [{ competency: "Communication", anchor: "exceeds" }],
      },
    ],
  },
  {
    question:
      "How would you find and fix a slow page in a React app used by more than a million people?",
    why: "Performance is on the role; the CV mentions scale but no performance work.",
    kind: "technical",
    target: { requirement: "Performance" },
    priority: 3,
    sources: [req("Performance"), { cv: F.claims.tracking.id }],
    keyPoints: [
      {
        text: "Measures first, with real user data or profiling, before changing code",
        sources: [req("Performance")],
      },
      {
        text: "Names concrete fixes such as code splitting or fewer re-renders",
        sources: [req("Performance")],
      },
      {
        text: "Checks the fix with the same measurement afterwards",
        sources: [req("Performance")],
      },
    ],
  },
  {
    question:
      "The role mentors two engineers. Tell me about someone you helped grow, and how you knew it was working.",
    why: "Mentoring is on the role; the CV doesn't describe it.",
    kind: "behavioural",
    target: { requirement: "Mentoring" },
    priority: 3,
    sources: [req("Mentoring")],
    keyPoints: [
      {
        text: "Describes regular, specific support such as reviews or pairing",
        sources: [req("Mentoring")],
      },
      { text: "Adjusted the approach to what the person needed", sources: [req("Mentoring")] },
      { text: "Names a visible result, such as more ownership", sources: [req("Mentoring")] },
    ],
  },
];

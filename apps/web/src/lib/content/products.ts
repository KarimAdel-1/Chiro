import type { IconName } from "@/components/icons";
import type { Tint } from "@/components/marketing/page-blocks";

/** Product module pages (/product/[slug]). Honest copy: describes what the product does. */

export type VisualKey =
  | "add-candidate"
  | "chips"
  | "prepare"
  | "plan"
  | "interview"
  | "coverage"
  | "desktop"
  | "recovery"
  | "assess"
  | "evidence"
  | "decide"
  | "decision";

export type ProductModule = {
  slug: string;
  icon: IconName;
  name: string;
  tagline: string;
  description: string;
  heroVisual: VisualKey;
  tint: Tint;
  steps: { title: string; body: string }[];
  capabilities: { icon: IconName; title: string; body: string }[];
  spotlight: { title: string; body: string; points: string[]; visual: VisualKey; tint: Tint };
  safeguards: string[];
  faqs: { q: string; a: string }[];
};

export const PRODUCTS: ProductModule[] = [
  {
    slug: "candidates",
    icon: "candidates",
    name: "Candidates & roles",
    tagline: "One pipeline for every role and every client",
    description:
      "Bring CVs, roles and stages together for your whole team. Key facts are extracted from each CV for you to check, and every role carries the requirements and rubric your interviewers assess against.",
    heroVisual: "add-candidate",
    tint: "warm",
    steps: [
      {
        title: "Create the role",
        body: "Must-have and nice-to-have requirements, the hiring team and a rubric of competencies.",
      },
      {
        title: "Add candidates",
        body: "Upload CVs; names, experience and skills are extracted and linked to their source in the CV.",
      },
      {
        title: "Move the pipeline",
        body: "Stages, owners and history for every candidate, with every change recorded.",
      },
    ],
    capabilities: [
      {
        icon: "upload",
        title: "CV parsing you can check",
        body: "Every extracted fact points to where it came from. Nothing is silently trusted.",
      },
      {
        icon: "roles",
        title: "Roles with rubrics",
        body: "Competencies with clear level descriptions, versioned once they're in use.",
      },
      {
        icon: "filter",
        title: "Stages and owners",
        body: "See who owns each candidate and what's waiting on whom.",
      },
      {
        icon: "team",
        title: "Client separation",
        body: "Agencies keep each client's roles, notes and knowledge apart.",
      },
      {
        icon: "search",
        title: "Search and filters",
        body: "Find candidates by role, stage, tag or latest activity.",
      },
      {
        icon: "lock",
        title: "Role-based access",
        body: "Interviewers see what they need for their interviews, nothing more.",
      },
    ],
    spotlight: {
      title: "See the whole pipeline at a glance",
      body: "Counts by stage update as your team works, so you always know who's moving forward and what needs attention.",
      points: [
        "Shortlists backed by evidence",
        "Stalled candidates surfaced",
        "History of every move",
      ],
      visual: "chips",
      tint: "mint",
    },
    safeguards: [
      "Extracted CV facts are suggestions until a person confirms them",
      "Protected characteristics are never extracted or used",
      "Each workspace's candidates are isolated at the database level",
    ],
    faqs: [
      {
        q: "Which CV formats are supported?",
        a: "PDF and Word documents. Scanned images are on the roadmap.",
      },
      {
        q: "Can we import candidates in bulk?",
        a: "Bulk import is planned; during early access we help you move existing pipelines.",
      },
      {
        q: "Who can see a candidate?",
        a: "Members of the workspace with access to that role. Interviewers only see candidates they interview.",
      },
    ],
  },
  {
    slug: "preparation",
    icon: "doc",
    name: "Interview preparation",
    tagline: "Walk into every interview knowing what to ask and why",
    description:
      "A briefing maps the CV against the role's requirements, flags claims worth probing, and plans questions for every competency, so each interviewer covers what matters.",
    heroVisual: "prepare",
    tint: "peach",
    steps: [
      {
        title: "Read the briefing",
        body: "Strengths, gaps and claims to probe, each linked back to the CV.",
      },
      {
        title: "Review the plan",
        body: "Questions grouped by competency, drawn from your question bank and the role.",
      },
      {
        title: "Adjust and share",
        body: "Edit the plan, assign competencies to interviewers, and share it with the panel.",
      },
    ],
    capabilities: [
      {
        icon: "doc",
        title: "CV-to-role briefing",
        body: "What the CV shows against each must-have, with sources.",
      },
      {
        icon: "quote",
        title: "Claims to probe",
        body: "Neutral prompts for statements that need more detail.",
      },
      {
        icon: "roles",
        title: "Competency plans",
        body: "Every competency in the rubric gets questions.",
      },
      {
        icon: "reports",
        title: "Your question bank",
        body: "Plans use your workspace's own questions first.",
      },
      {
        icon: "team",
        title: "Panel split",
        body: "Assign competencies across interviewers to avoid repetition.",
      },
      {
        icon: "clock",
        title: "Ready in minutes",
        body: "Prep that used to take an hour, done before your coffee.",
      },
    ],
    spotlight: {
      title: "A plan that covers the whole rubric",
      body: "Coverage is visible before the interview starts, so no competency is left untested.",
      points: ["Questions per competency", "Time estimates", "Follow-up prompts ready"],
      visual: "plan",
      tint: "lilac",
    },
    safeguards: [
      "Questions are screened for protected topics before you see them",
      "Briefings never infer personality or characteristics",
      "Plans are drafts until an interviewer accepts them",
    ],
    faqs: [
      {
        q: "Where do questions come from?",
        a: "Your question bank first, then suggestions grounded in the role's requirements and the CV.",
      },
      {
        q: "Can we edit the plan?",
        a: "Yes. The plan is yours to change; the copilot follows it during the interview.",
      },
      {
        q: "Is the briefing shared with the candidate?",
        a: "No. Briefings are internal to your workspace.",
      },
    ],
  },
  {
    slug: "copilot",
    icon: "spark",
    name: "Live copilot",
    tagline: "The next best question, while you talk",
    description:
      "After consent, the copilot listens to the interview and suggests follow-up questions grounded in the CV, the job requirements and what the candidate just said, while tracking which competencies are covered.",
    heroVisual: "interview",
    tint: "lilac",
    steps: [
      {
        title: "Consent first",
        body: "Recording starts only after the interviewer confirms the candidate agreed.",
      },
      {
        title: "Listen and suggest",
        body: "Follow-ups appear within seconds, linked to the CV and the plan.",
      },
      {
        title: "Track coverage",
        body: "See which competencies have evidence and which still need questions.",
      },
    ],
    capabilities: [
      {
        icon: "spark",
        title: "Grounded follow-ups",
        body: "Suggestions reference the CV and what was just said.",
      },
      {
        icon: "check",
        title: "Coverage tracking",
        body: "Competencies light up as evidence is gathered.",
      },
      {
        icon: "shield",
        title: "Screened suggestions",
        body: "Job-related only. Blocked if a safety check fails.",
      },
      {
        icon: "mic",
        title: "Speaker separation",
        body: "Interviewer and candidate are kept on separate channels.",
      },
      {
        icon: "eye",
        title: "Glanceable UI",
        body: "One suggestion at a time, so you stay in the conversation.",
      },
      {
        icon: "bolt",
        title: "Low latency",
        body: "Suggestions arrive while the topic is still live.",
      },
    ],
    spotlight: {
      title: "Never miss a competency",
      body: "Coverage updates as the conversation moves, so you know what to ask before time runs out.",
      points: ["Live coverage map", "Gaps flagged before the end", "Plan stays in view"],
      visual: "coverage",
      tint: "blue",
    },
    safeguards: [
      "No recording or transcription without recorded consent",
      "Suggestions about protected topics are blocked, and so is anything when checks fail",
      "No emotion, personality or voice analysis, ever",
    ],
    faqs: [
      {
        q: "Does a bot join the call?",
        a: "No. The desktop app runs on the interviewer's computer beside any video call, or in the room.",
      },
      {
        q: "What languages are supported?",
        a: "English first during early access; more languages will follow.",
      },
      {
        q: "Can the candidate see the suggestions?",
        a: "No. Suggestions are visible only to the interviewer.",
      },
    ],
  },
  {
    slug: "desktop-app",
    icon: "desktop",
    name: "Desktop app",
    tagline: "Your interview companion, in the room or on any call",
    description:
      "A lightweight app for Windows that shows the candidate briefing, runs the consent check, records interviewer and candidate on separate channels, and syncs the session securely when you finish.",
    heroVisual: "desktop",
    tint: "blue",
    steps: [
      { title: "Open the interview", body: "Briefing, plan and candidate details in one window." },
      {
        title: "Check consent, start",
        body: "A clear consent step, then capture begins on separate channels.",
      },
      {
        title: "Finish and sync",
        body: "The recording and session details upload securely to your workspace.",
      },
    ],
    capabilities: [
      {
        icon: "video",
        title: "Works with any call",
        body: "Teams, Zoom, Meet, Webex, or in person.",
      },
      {
        icon: "mic",
        title: "Separate channels",
        body: "Mic and system audio never mixed, so speakers stay clear.",
      },
      {
        icon: "lock",
        title: "Encrypted on disk",
        body: "Local recordings are encrypted until they're safely uploaded.",
      },
      {
        icon: "bolt",
        title: "Recovers from drops",
        body: "Network gaps are filled from the recording afterwards.",
      },
      {
        icon: "clock",
        title: "Accurate timings",
        body: "Start, end and duration come from the recording itself.",
      },
      {
        icon: "upload",
        title: "Resumable upload",
        body: "Large recordings upload in parts and resume after interruptions.",
      },
    ],
    spotlight: {
      title: "Built to survive real networks",
      body: "If the connection drops mid-interview, recording continues and the gaps are recovered from the audio afterwards.",
      points: ["Gap ledger per session", "Batch re-transcription", "Clear status on every session"],
      visual: "recovery",
      tint: "mint",
    },
    safeguards: [
      "Capture cannot start before the consent step is completed",
      "Local audio is deleted only after the server confirms the upload",
      "Sign-in uses your workspace account; nothing is stored in plain text",
    ],
    faqs: [
      { q: "Which operating systems?", a: "Windows first. macOS is planned." },
      {
        q: "Do we need headphones?",
        a: "Recommended for video calls; the app also removes echo between channels.",
      },
      {
        q: "What if the laptop crashes?",
        a: "The session is saved as it goes and resumes or uploads when the app restarts.",
      },
    ],
  },
  {
    slug: "ratings",
    icon: "scale",
    name: "Evidence-based ratings",
    tagline: "Proposed with quotes, decided by people",
    description:
      "After the interview, each competency gets a proposed level with the quotes that support it. Weak or missing evidence is labelled, never filled in, and an interviewer confirms or changes every rating.",
    heroVisual: "assess",
    tint: "rose",
    steps: [
      {
        title: "Review the proposal",
        body: "A level for each competency, with timestamped quotes as evidence.",
      },
      {
        title: "Check the evidence",
        body: "Jump to the moment in the recording behind every quote.",
      },
      { title: "Confirm or change", body: "Nothing counts until an interviewer confirms it." },
    ],
    capabilities: [
      {
        icon: "quote",
        title: "Quoted evidence",
        body: "Every proposal cites what the candidate actually said.",
      },
      {
        icon: "scale",
        title: "Your rubric",
        body: "Levels follow the anchors your team agreed for the role.",
      },
      { icon: "eye", title: "Gaps labelled", body: '"Not enough evidence" instead of a guess.' },
      {
        icon: "check",
        title: "Human confirmation",
        body: "Interviewers confirm or edit each rating.",
      },
      {
        icon: "clock",
        title: "Jump to the moment",
        body: "Quotes link to the exact time in the recording.",
      },
      { icon: "reports", title: "Versioned", body: "Changes after approval create a new version." },
    ],
    spotlight: {
      title: "Evidence you can stand behind",
      body: "Quotes are checked against the transcript, so every rating traces back to something real.",
      points: [
        "Quotes verified against the source",
        "Timestamps for every quote",
        "No invented evidence",
      ],
      visual: "evidence",
      tint: "peach",
    },
    safeguards: [
      "Ratings are proposals until a person confirms them",
      "Quotes must match the transcript exactly, or they're rejected",
      "No scores from voice, face, tone or personality",
    ],
    faqs: [
      {
        q: "Can we use our own rubric?",
        a: "Yes. Ratings use the competencies and level anchors defined on the role.",
      },
      {
        q: "What if the evidence is thin?",
        a: 'The competency is labelled "not enough evidence" and suggested for a follow-up.',
      },
      {
        q: "Who can change a confirmed rating?",
        a: "The interviewer, before the report is approved. After that, changes create a new version.",
      },
    ],
  },
  {
    slug: "reports",
    icon: "reports",
    name: "Reports & selection",
    tagline: "Share clear reports and compare candidates fairly",
    description:
      "Turn confirmed ratings into a structured report, share it with hiring managers or clients, compare candidates side by side on the same rubric, and record the decision with its reasons.",
    heroVisual: "decide",
    tint: "mint",
    steps: [
      {
        title: "Draft the report",
        body: "A structured write-up from confirmed ratings and evidence.",
      },
      {
        title: "Approve and share",
        body: "Edit, approve, and share with the hiring manager or client.",
      },
      {
        title: "Compare and decide",
        body: "Same rubric for everyone; record the decision and why.",
      },
    ],
    capabilities: [
      {
        icon: "reports",
        title: "Structured reports",
        body: "Summary, competencies, evidence and open questions.",
      },
      {
        icon: "team",
        title: "Side-by-side comparison",
        body: "Every candidate on the same rubric, gaps visible.",
      },
      { icon: "check", title: "Decision records", body: "Who decided, when, and the reasons." },
      { icon: "lock", title: "Approval workflow", body: "Reports are drafts until approved." },
      {
        icon: "upload",
        title: "Client-ready sharing",
        body: "Share approved reports outside the workspace securely.",
      },
      {
        icon: "clock",
        title: "Full history",
        body: "Versions and approvals are kept in the audit log.",
      },
    ],
    spotlight: {
      title: "From interview to offer, recorded",
      body: "When the decision is made, it's recorded with its reasons, so every hire is explainable later.",
      points: ["Decision with reasons", "Offer status tracked", "Audit trail for every step"],
      visual: "decision",
      tint: "lilac",
    },
    safeguards: [
      'No AI-only rankings or "top candidate" picks',
      "Approved reports never change silently",
      "Comparisons show missing evidence instead of hiding it",
    ],
    faqs: [
      {
        q: "Can clients see reports?",
        a: "Approved reports can be shared with people outside the workspace through secure links.",
      },
      {
        q: "Does the AI pick the best candidate?",
        a: "No. Comparisons show evidence side by side; people make the decision.",
      },
      { q: "Can we export reports?", a: "PDF export is planned during early access." },
    ],
  },
];

export function getProduct(slug: string): ProductModule | undefined {
  return PRODUCTS.find((p) => p.slug === slug);
}

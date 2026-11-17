import type { CoverageRow, Line, Suggestion } from "./panels";

/** Demo content for the live-panel previews (spec 06). Fictional people only. */

export const PRACTICE_PERSONA = {
  name: "Sam Rivera",
  role: "Backend Engineer",
  seniority: "6 years",
  background:
    "Six years on payment and order systems at a mid-size online shop. Strong on PostgreSQL and queues; lighter on load testing.",
  weakSpots: ["Claim that contradicts the CV", "Vague answer"],
};

export const PRACTICE_LINES: Line[] = [
  {
    id: "l1",
    speaker: "interviewer",
    name: "Alex Kim",
    at: "00:04",
    text: "Hi Sam, thanks for joining. How's your day going so far?",
  },
  {
    id: "l2",
    speaker: "candidate",
    name: "Sam Rivera",
    at: "00:08",
    text: "Pretty good, thanks! Second coffee, so I'm ready. How about you?",
  },
  {
    id: "l3",
    speaker: "interviewer",
    name: "Alex Kim",
    at: "00:15",
    text: "Good, thanks. Can you tell me about a service you scaled recently?",
  },
  {
    id: "l4",
    speaker: "candidate",
    name: "Sam Rivera",
    at: "00:21",
    text: "Sure. So, last year I moved our order service from a single Postgres instance to read replicas, and we put a queue in front of the payment calls. Peak traffic went up about four times without new incidents.",
  },
  {
    id: "l5",
    speaker: "interviewer",
    name: "Alex Kim",
    at: "01:02",
    text: "Did you lead that migration yourself?",
  },
  {
    id: "l6",
    speaker: "candidate",
    name: "Sam Rivera",
    at: "01:06",
    text: "Hmm, well, the platform team ran most of the cut-over. I did the queue part and, um, the monitoring for it.",
  },
];
export const PRACTICE_LIVE: Line = {
  id: "l7",
  speaker: "candidate",
  name: "Sam Rivera",
  at: "01:31",
  text: "For retries we used, uh, idempotency keys on the payment calls, so a",
  live: true,
};

export const SUGGESTIONS: Suggestion[] = [
  {
    id: "s1",
    kind: "clash",
    question:
      "To clarify: earlier you mentioned you moved the order service (00:21); now the platform team ran the cut-over (01:06). Could you walk me through it?",
    why: "Two statements about who led the migration don't match.",
    sources: [
      { label: "Transcript 00:21" },
      { label: "Transcript 01:06" },
      { label: "CV: Led the order-service migration" },
    ],
    keyPoints: [],
  },
  {
    id: "s2",
    kind: "gap",
    question:
      "How did you load test the replicas before peak traffic, and what did the tests find?",
    why: "Load testing is a must-have and hasn't come up yet.",
    sources: [
      { label: "Requirement: Load testing" },
      { label: "CV: Wrote the load-testing guide" },
    ],
    keyPoints: [
      "Realistic traffic shape, not just volume",
      "Found limits before production",
      "Changed something because of it",
    ],
  },
  {
    id: "s3",
    kind: "claim",
    question: "What made the payment retries safe to repeat when the provider timed out?",
    why: "The candidate is starting to explain retries; ask for the mechanism.",
    sources: [{ label: "Requirement: Queues and retries" }, { label: "Transcript 01:31" }],
    keyPoints: ["Idempotency keys", "Timeouts vs. failures", "What happens on a duplicate"],
    pinned: true,
  },
];

export const COVERAGE: CoverageRow[] = [
  { id: "r1", label: "PostgreSQL at scale", must: true, state: "covered" },
  { id: "r2", label: "Queues and retries", must: true, state: "touched" },
  { id: "r3", label: "Load testing", must: true, state: "none" },
  { id: "r4", label: "Incident ownership", must: false, state: "touched" },
  { id: "r5", label: "Payments integrations", must: false, state: "covered" },
];

export const LIVE_LINES: Line[] = [
  {
    id: "d1",
    speaker: "interviewer",
    name: "Alex Kim",
    at: "12:02",
    text: "Let's talk about on-call. What does a bad night look like for you?",
  },
  {
    id: "d2",
    speaker: "candidate",
    name: "Maya Okafor",
    at: "12:08",
    text: "Usually a queue backing up. Last spring the payment worker stopped acknowledging messages, so the queue grew for about forty minutes before the alert fired.",
  },
  {
    id: "d3",
    speaker: "interviewer",
    name: "Alex Kim",
    at: "12:41",
    text: "What did you change afterwards?",
  },
  {
    id: "d4",
    speaker: "candidate",
    name: "Maya Okafor",
    at: "12:45",
    text: "We alert on queue age now, not length, and the worker has a health check that restarts it. I also wrote the runbook the team still uses.",
  },
];
export const LIVE_NOW: Line = {
  id: "d5",
  speaker: "candidate",
  name: "Maya Okafor",
  at: "13:20",
  text: "And we started doing game days every quarter, where we",
  live: true,
};

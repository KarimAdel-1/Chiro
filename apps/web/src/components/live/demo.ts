import type { CoverageRowView, TranscriptLine } from "@ii/ui/live";
import type { SuggestionOut } from "@ii/validation";

/** Demo content for the desktop live-window preview (spec 06). Fictional people only. */

const R = (n: number) => `00000000-0000-4000-8000-00000000010${n}`;
const S = (n: number) => `00000000-0000-4000-8000-00000000020${n}`;
const at = "2026-11-17T09:13:20.000Z";

export const DEMO_LABELS = {
  requirement: (id: string) =>
    ({ [R(1)]: "Load testing", [R(2)]: "Queues and retries", [R(3)]: "PostgreSQL at scale" })[id],
};

export const LIVE_LINES: TranscriptLine[] = [
  {
    id: "d1",
    who: "interviewer",
    name: "Alex Kim",
    atMs: 722_000,
    text: "Let's talk about on-call. What does a bad night look like for you?",
  },
  {
    id: "d2",
    who: "candidate",
    name: "Maya Okafor",
    atMs: 728_000,
    text: "Usually a queue backing up. Last spring the payment worker stopped acknowledging messages, so the queue grew for about forty minutes before the alert fired.",
  },
  {
    id: "d3",
    who: "interviewer",
    name: "Alex Kim",
    atMs: 761_000,
    text: "What did you change afterwards?",
  },
  {
    id: "d4",
    who: "candidate",
    name: "Maya Okafor",
    atMs: 765_000,
    text: "We alert on queue age now, not length, and the worker has a health check that restarts it. I also wrote the runbook the team still uses.",
  },
  {
    id: "d5",
    who: "candidate",
    name: "Maya Okafor",
    atMs: 800_000,
    text: "And we started doing game days every quarter, where we",
    live: true,
  },
];

export const SUGGESTIONS: SuggestionOut[] = [
  {
    id: S(1),
    type: "cover_gap",
    question:
      "How did you load test the replicas before peak traffic, and what did the tests find?",
    why: "Load testing is a must-have and hasn't come up yet.",
    targets: [R(1)],
    sources: [{ kind: "requirement", requirementId: R(1) }],
    keyPoints: [
      {
        text: "Realistic traffic shape, not just volume",
        sources: [{ kind: "requirement", requirementId: R(1) }],
      },
      {
        text: "Found limits before production",
        sources: [{ kind: "requirement", requirementId: R(1) }],
      },
      {
        text: "Changed something because of it",
        sources: [{ kind: "requirement", requirementId: R(1) }],
      },
    ],
    priority: 1,
    status: "shown",
    origin: "model",
    shownAt: at,
  },
  {
    id: S(2),
    type: "follow_up",
    question: "What made the payment retries safe to repeat when the provider timed out?",
    why: "The candidate mentioned the payment worker; ask for the mechanism.",
    targets: [R(2)],
    sources: [
      {
        kind: "transcript",
        segmentIds: [S(9)],
        quote: "the payment worker stopped acknowledging messages",
        atMs: 728_000,
      },
    ],
    keyPoints: [],
    priority: 2,
    status: "pinned",
    origin: "model",
    shownAt: at,
  },
];

export const COVERAGE: CoverageRowView[] = [
  {
    targetType: "requirement",
    targetId: R(3),
    label: "PostgreSQL at scale",
    must: true,
    level: "covered",
    source: "ai",
  },
  {
    targetType: "requirement",
    targetId: R(2),
    label: "Queues and retries",
    must: true,
    level: "touched",
    source: "ai",
  },
  {
    targetType: "requirement",
    targetId: R(1),
    label: "Load testing",
    must: true,
    level: "not_covered",
    source: "ai",
  },
];

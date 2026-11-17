import { FakeLlmProvider } from "./fake";
import type { ProviderRequest } from "./types";

/**
 * Fake-provider mode for the live copilot and practice (spec 06 D25, `AI_FAKE=1`): deterministic
 * answers built from what each rendered prompt contains, so E2E, CI and the demo show the whole
 * flow (suggestions with sources and key points, coverage, a neutral clash, a candidate who
 * answers like a person) with no paid call. Never opens a network connection.
 */

const input = (r: ProviderRequest) =>
  r.messages
    .filter((m): m is { role: "user"; content: string } => m.role === "user")
    .map((m) => m.content)
    .join("\n");

type Line = { id: string; text: string };

function lines(text: string, re: RegExp): Line[] {
  return [...text.matchAll(re)].map((m) => ({ id: m[1]!, text: m[2]!.trim() }));
}

const requirements = (t: string) => lines(t, /^- (r\d+) \(must-have\) (.+)$/gm);
const transcript = (t: string) =>
  [...t.matchAll(/^\[(s\d+) [0-9:]+\] (interviewer|candidate|other): (.+)$/gm)].map((m) => ({
    id: m[1]!,
    speaker: m[2]!,
    text: m[3]!.trim(),
  }));
const plan = (t: string) => lines(t, /^- (p\d+) \[open[^\]]*\] (.+)$/gm);
const notCovered = (t: string) =>
  new Set([...t.matchAll(/^(r\d+): not_covered$/gm)].map((m) => m[1]!));
const facts = (t: string) => lines(t, /^- (f_[a-z0-9]+): (.+)$/gm);

const words = (s: string, n: number) => s.split(/\s+/).slice(0, n).join(" ");

function suggestLines(t: string): string {
  const said = transcript(t).filter((s) => s.speaker === "candidate");
  const last = said.at(-1);
  const reqs = requirements(t);
  const gaps = notCovered(t);
  const gap = reqs.find((r) => gaps.has(r.id)) ?? reqs[0];
  const open = plan(t)[0];
  const out: unknown[] = [];
  if (last) {
    out.push({
      type: "follow_up",
      question: "Could you walk me through a concrete example of that, step by step?",
      why: "The last answer stayed general; an example shows hands-on depth.",
      targets: gap ? [gap.id] : [],
      sources: [{ kind: "transcript", id: last.id, quote: words(last.text, 6) }],
      keyPoints: [
        {
          text: "A specific situation and their own role in it",
          sources: [{ kind: "transcript", id: last.id, quote: words(last.text, 6) }],
        },
        {
          text: "The decision they made and why",
          sources: [{ kind: "transcript", id: last.id, quote: words(last.text, 6) }],
        },
        {
          text: "What happened as a result",
          sources: [{ kind: "transcript", id: last.id, quote: words(last.text, 6) }],
        },
      ],
      priority: 1,
    });
  }
  if (gap) {
    out.push({
      type: "cover_gap",
      question: `How have you handled ${gap.text.replace(/[.?!]+$/, "").toLowerCase()} in your recent work?`,
      why: "A must-have requirement that hasn't come up yet.",
      targets: [gap.id],
      sources: [{ kind: "requirement", id: gap.id }],
      keyPoints: [
        {
          text: "A real project where it mattered",
          sources: [{ kind: "requirement", id: gap.id }],
        },
        { text: "Tools or methods they used", sources: [{ kind: "requirement", id: gap.id }] },
        {
          text: "Limits or trade-offs they ran into",
          sources: [{ kind: "requirement", id: gap.id }],
        },
      ],
      priority: 1,
    });
  }
  if (open) {
    out.push({
      type: "planned",
      question: open.text,
      why: "An open question from your interview plan.",
      targets: [],
      sources: [{ kind: "plan_item", id: open.id }],
      keyPoints: [],
      priority: 2,
    });
  }
  return out.map((o) => JSON.stringify(o)).join("\n");
}

function coverage(t: string) {
  const said = transcript(t).filter((s) => s.speaker === "candidate");
  const changes = requirements(t).flatMap((r) => {
    const key = r.text
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 3);
    const hits = said.filter((s) => key.some((k) => s.text.toLowerCase().includes(k)));
    if (!hits.length) return [];
    return [
      {
        targetId: r.id,
        level: hits.length >= 2 ? "covered" : "touched",
        segmentIds: hits.slice(-3).map((h) => h.id),
      },
    ];
  });
  return { changes };
}

const TEAM = /team of (\d+)|(\d+) (?:engineers|people|developers)/i;

function claims(t: string) {
  const said = transcript(t).filter((s) => s.speaker === "candidate");
  const last = said.at(-1);
  const out: { claims: unknown[]; clashes: unknown[] } = { claims: [], clashes: [] };
  if (!last) return out;
  const m = TEAM.exec(last.text);
  if (!m) return out;
  const n = m[1] ?? m[2]!;
  out.claims.push({
    kind: "team_size",
    subject: "team size",
    value: `${n} people`,
    quote: m[0],
    segmentIds: [last.id],
  });
  const fact = facts(t).find((f) => {
    const fm = TEAM.exec(f.text);
    return fm && (fm[1] ?? fm[2]) !== n;
  });
  if (fact) out.clashes.push({ claimIndex: 0, otherClaimId: null, factId: fact.id });
  return out;
}

function candidateAnswer(t: string): string {
  const convo = [...t.matchAll(/^(Interviewer|You): (.+)$/gm)];
  const q = (convo.filter((c) => c[1] === "Interviewer").at(-1)?.[2] ?? "").toLowerCase();
  const answers = (convo.filter((c) => c[1] === "You").length ?? 0) + 1;
  if (/how(?:'s| is| are) (?:your day|you|it going)|thanks for joining/.test(q))
    return "Pretty good, thanks! A bit of coffee and I'm ready. How about you?";
  if (/\b(old|age|children|kids|married|religion|pregnan|born|nationality)\b/.test(q))
    return "I'd rather keep that private, if that's okay. Happy to talk about my work, though.";
  if (/weather|football|favourite (?:food|film|movie)/.test(q))
    return "Ha, not sure how that relates to the role, but sure, briefly: it's been fine. Happy to get back to the work questions.";
  if (/differs from your cv/i.test(t) && answers >= 2)
    return "Hmm, well, at that time I was leading a team of 12 engineers, and we owned the whole checkout flow end to end.";
  const point = /- [^\n]*?(?:Built|Moved|Led|Designed|Introduced|Wrote|Ran)[^\n]*/
    .exec(t)?.[0]
    ?.replace(/^- /, "");
  return point
    ? `Sure. So, in my last role I ${point.charAt(0).toLowerCase()}${point.slice(1).replace(/\.$/, "")}. It took a few iterations, but it worked out well.`
    : "Sure. In my last role I worked on our order and payment services, mostly the queues and the database side.";
}

const FAKE_PERSONA = {
  name: "Robin Avery",
  seniority: "Mid-level",
  background:
    "Four years building web services for a fictional retail company. Solid on APIs; newer to incident ownership.",
  strengths: ["API design", "Testing"],
  gaps: ["Production incidents"],
  cv: {
    headline: "Software Engineer",
    summary: "Builds and maintains web services and their tests.",
    skills: ["TypeScript", "PostgreSQL", "Docker", "REST"],
    experience: [
      {
        company: "Litware Retail (fictional)",
        title: "Software Engineer",
        start: "2022-02",
        end: "present",
        points: [
          "Built the returns API used by the mobile app.",
          "Worked in a team of 4 engineers on the order platform.",
        ],
      },
    ],
  },
  scriptedAnswers: [
    "Sure. I build web services for a retail company, mostly APIs and their tests.",
    "I built our returns API; the tricky part was keeping it consistent with the order system.",
    "Honestly, I haven't led an incident yet, but I've been on the rota.",
  ],
};

/** The fake provider for `AI_FAKE=1`. */
export function createFakeLiveProvider(
  opts: ConstructorParameters<typeof FakeLlmProvider>[0] = {},
): FakeLlmProvider {
  return new FakeLlmProvider(opts)
    .on(
      (r) => r.output?.name === "safety_verdicts",
      (r) => {
        const n = input(r).match(/^\d+\./gm)?.length ?? 0;
        return {
          kind: "json",
          value: {
            verdicts: Array.from({ length: n }, (_, i) => ({
              index: i + 1,
              verdict: "allow",
              categories: [],
              reason: "Job-related.",
            })),
          },
        };
      },
    )
    .on(
      (r) => r.output?.name === "coverage",
      (r) => ({ kind: "json", value: coverage(input(r)) }),
    )
    .on(
      (r) => r.output?.name === "claims",
      (r) => ({ kind: "json", value: claims(input(r)) }),
    )
    .on(
      (r) => r.output?.name === "summary",
      () => ({
        kind: "json",
        value: { summary: "The interview so far covered the candidate's recent backend work." },
      }),
    )
    .on(
      (r) => r.output?.name === "term",
      (r) => {
        const term =
          /<data source="document" id="term">\n([\s\S]*?)\n<\/data>/.exec(input(r))?.[1]?.trim() ??
          "term";
        return {
          kind: "json",
          value: {
            kind: "term",
            text: `${term}: a technical concept used in this role's day-to-day work.`,
          },
        };
      },
    )
    .on(
      (r) => r.instructions.startsWith("Create a fictional job candidate"),
      () => ({ kind: "json", value: FAKE_PERSONA }),
    )
    .on(
      (r) => r.instructions.startsWith("You play a fictional job candidate"),
      (r) => ({ kind: "text", text: candidateAnswer(input(r)) }),
    )
    .on(
      (r) => r.instructions.startsWith("You help a human interviewer during a live job interview"),
      (r) => ({ kind: "text", text: suggestLines(input(r)) }),
    )
    .on(() => true, { kind: "json", value: {} });
}

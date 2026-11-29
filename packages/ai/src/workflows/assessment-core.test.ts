import { describe, expect, it } from "vitest";
import { z } from "zod";
import { PROMPTS_DIR } from "../index";
import { AgentRegistry } from "../registry/agents";
import { loadPromptRegistry } from "../registry/prompts";
import { ToolRegistry } from "../registry/tools";
import { ASSESSMENT_AGENTS, ComparisonOutput } from "./assessment-agents";
import {
  chooseKeyPoints,
  clarifyClashText,
  clarifyCvText,
  jaccard,
  locateInFact,
  locateInSegments,
  exchangeLines,
  exchangePairs,
  pairQuestions,
  policyResult,
  ratingTargets,
  renderTranscript,
  roleOf,
  transcriptLimitations,
  type CoreSegment,
} from "./assessment-core";

/** Spec 03 task 4.1 and 4.4: the analysis's pure code and the agent definitions. */

let n = 0;
const seg = (role: CoreSegment["role"], text: string, startMs = n * 5_000): CoreSegment => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  seq: n,
  startMs,
  endMs: startMs + 4_000,
  role,
  text,
});

describe("roleOf (same rule as the live copilot)", () => {
  it("maps channels and labels", () => {
    expect(roleOf({ channel: "system", speaker: "system" })).toBe("candidate");
    expect(roleOf({ channel: "synthetic", speaker: "candidate" })).toBe("candidate");
    expect(roleOf({ channel: "mic", speaker: "interviewer" })).toBe("interviewer");
    expect(roleOf({ channel: "mic", speaker: "pending" })).toBe("other");
    expect(roleOf({ channel: "mic", speaker: "candidate" })).toBe("candidate");
    expect(roleOf({ channel: "mic", speaker: "spk_1" }, new Map([["spk_1", "candidate"]]))).toBe(
      "candidate",
    );
  });
});

describe("pairQuestions (D2)", () => {
  it("pairs interviewer runs with the candidate runs that follow, skipping unknown speakers", () => {
    const s = [
      seg("candidate", "Hi, nice to meet you."), // no question before it
      seg("interviewer", "Thanks for joining."),
      seg("interviewer", "How did you partition the ledger?"),
      seg("other", "(noise)"),
      seg("candidate", "We partitioned by month."),
      seg("candidate", "Old partitions moved to cold storage."),
      seg("interviewer", "And the indexes?"), // no answer
    ];
    const pairs = pairQuestions(s);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({
      index: 0,
      questionText: "Thanks for joining. How did you partition the ledger?",
      answerText: "We partitioned by month. Old partitions moved to cold storage.",
      questionSegmentIds: [s[1]!.id, s[2]!.id],
      answerSegmentIds: [s[4]!.id, s[5]!.id],
      atMs: s[1]!.startMs,
    });
  });

  it("stops at the maximum and keeps the end of a long question", () => {
    const s = Array.from({ length: 10 }, (_, i) => [
      seg("interviewer", `${"context ".repeat(100)}question ${i}?`),
      seg("candidate", `answer ${i}`),
    ]).flat();
    const pairs = pairQuestions(s, 3);
    expect(pairs).toHaveLength(3);
    expect(pairs[0]!.questionText.length).toBe(600);
    expect(pairs[0]!.questionText.endsWith("question 0?")).toBe(true);
  });
});

describe("chooseKeyPoints (D3)", () => {
  const q = "How would you partition a ledger table that grows quickly?";
  it("question bank first, then plan, then live suggestion; else rubric", () => {
    const plan = [
      {
        id: "p1",
        text: "How would you partition a ledger table that grows fast?",
        keyPoints: ["By time"],
      },
    ];
    const bank = [
      {
        id: "b1",
        text: "How would you partition a ledger table that grows quickly?",
        keyPoints: ["Range by month"],
      },
    ];
    const sug = [{ id: "s1", text: q, keyPoints: ["Detach old partitions"] }];
    expect(chooseKeyPoints(q, { bank, plan, suggestions: sug })).toMatchObject({
      source: "bank",
      keyPoints: ["Range by month"],
    });
    expect(chooseKeyPoints(q, { bank: [], plan, suggestions: sug })).toMatchObject({
      source: "plan",
      planItemId: "p1",
    });
    expect(chooseKeyPoints(q, { bank: [], plan: [], suggestions: sug })).toMatchObject({
      source: "suggestion",
      suggestionId: "s1",
    });
    expect(chooseKeyPoints("Tell me about your team.", { bank, plan, suggestions: sug })).toEqual({
      source: "rubric",
      planItemId: null,
      suggestionId: null,
      keyPoints: [],
    });
  });

  it("an option without key points never matches; Jaccard is symmetric and 1 for equal text", () => {
    expect(
      chooseKeyPoints(q, { bank: [{ id: "b", text: q, keyPoints: [] }], plan: [], suggestions: [] })
        .source,
    ).toBe("rubric");
    expect(jaccard("alpha beta gamma", "gamma beta alpha")).toBe(1);
    expect(jaccard("alpha beta", "beta gamma")).toBe(jaccard("beta gamma", "alpha beta"));
  });
});

describe("transcript and quotes (Req 13.1)", () => {
  const a = seg("interviewer", "How did you run the migration?", 61_000);
  const b = seg("candidate", "We moved the order tables first,", 65_000);
  const c = seg("candidate", "then switched reads to the new cluster.", 70_000);

  it("renders short IDs and roles, never names", () => {
    const r = renderTranscript([c, a, b]);
    expect(r.text.split("\n")).toEqual([
      "[s1 01:01] interviewer: How did you run the migration?",
      "[s2 01:05] candidate: We moved the order tables first,",
      "[s3 01:10] candidate: then switched reads to the new cluster.",
    ]);
    expect(r.idOf.get("s2")).toBe(b.id);
  });

  it("finds a quote in one segment, across two, or not at all", () => {
    expect(locateInSegments("moved the  order tables", [b, c])).toEqual({
      kind: "transcript",
      segmentIds: [b.id],
      quote: "moved the order tables",
      atMs: 65_000,
    });
    expect(locateInSegments("tables first, then switched reads", [b, c])).toMatchObject({
      segmentIds: [b.id, c.id],
      atMs: 65_000,
    });
    expect(locateInSegments("we never migrated anything", [b, c])).toBeNull();
  });

  it("finds a quote in a CV fact's text or CV quote", () => {
    const fact = {
      id: "f_ab12cd34",
      text: "Led a team of 5 engineers",
      quote: "Led a team of 5 engineers on checkout",
    };
    expect(locateInFact("team of 5", fact)).toEqual({
      kind: "cv",
      factId: "f_ab12cd34",
      quote: "team of 5",
    });
    expect(locateInFact("team of 12", fact)).toBeNull();
  });
});

describe("ratingTargets (D10)", () => {
  it("weights from the policy, communication recognised, one language competency per required language", () => {
    const t = ratingTargets(
      [
        {
          id: "c1",
          name: "System design",
          description: "",
          indicators: [],
          anchors: {},
          defaultWeight: 1,
        },
        {
          id: "c2",
          name: "Communication",
          description: "",
          indicators: [],
          anchors: {},
          defaultWeight: 2,
        },
      ],
      { weights: { c1: 4 }, languages: [{ id: "l1", language: "English", level: "C1" }] },
    );
    expect(t.map((x) => [x.label, x.weight, x.target === "competency" && x.communication])).toEqual(
      [
        ["System design", 4, false],
        ["Communication", 2, true],
        ["Language: English (C1)", 1, false],
      ],
    );
  });
});

describe("fixed neutral wording (FR-612)", () => {
  it("points to clarify and limitations never accuse", () => {
    const texts = [
      clarifyCvText({ cvQuote: "Led a team of 5", transcriptQuote: "a team of 2", atMs: 90_000 }),
      clarifyClashText({
        earlierQuote: "three years",
        earlierMs: 10_000,
        laterQuote: "five years",
        laterMs: 300_000,
      }),
      ...transcriptLimitations({ pendingSegments: 2, reconnects: 1, pausedMs: 65_000 }),
    ];
    expect(texts[0]).toBe(
      "To clarify: the CV says “Led a team of 5”; in the interview: “a team of 2” (01:30).",
    );
    expect(texts[1]).toBe("To clarify: earlier “three years” (00:10); later “five years” (05:00).");
    expect(texts).toHaveLength(5);
    for (const t of texts)
      expect(t).not.toMatch(/\b(lie|lied|false|dishonest|exaggerat|inconsistent)/i);
    expect(transcriptLimitations({ pendingSegments: 0, reconnects: 0, pausedMs: 0 })).toEqual([]);
  });
});

describe("assessment agents (task 4.2, 4.4)", () => {
  it("every agent and prompt passes the registry's startup checks", () => {
    const prompts = loadPromptRegistry(PROMPTS_DIR);
    expect(
      () => new AgentRegistry(ASSESSMENT_AGENTS, { prompts, tools: new ToolRegistry() }),
    ).not.toThrow();
  });

  it("every prompt renders from its agent's variables, with the transcript in a data block", () => {
    const prompts = loadPromptRegistry(PROMPTS_DIR);
    const samples: Record<string, unknown> = {
      "assessment.answer_evaluator": {
        roleTitle: "Backend Engineer",
        requirements: [{ id: "r1", text: "PostgreSQL" }],
        pairs: [
          { index: 0, question: "Q?", answer: "A.", keyPoints: ["k"], keyPointSource: "plan" },
          {
            index: 1,
            question: "Q2?",
            answer: "A2.",
            keyPoints: [],
            keyPointSource: "rubric",
            exchange: "[interviewer] Q2?\n[candidate] A2.",
          },
        ],
      },
      "assessment.exchanges": {
        roleTitle: "QA Engineer",
        lines: [
          { role: "interviewer", atMs: 0, text: "What is BDD?" },
          { role: "candidate", atMs: 2000, text: "Behaviour-driven development." },
        ],
      },
      "assessment.cv_consistency": {
        facts: [{ id: "f_ab12cd34", text: "Led a team" }],
        transcript: "[s1 00:00] candidate: hi",
      },
      "assessment.competency_assessor": {
        competency: { name: "Design", description: "", indicators: [], anchors: { meets: "m" } },
        answerReview: ["Q: correct"],
        transcript: "[s1 00:00] candidate: hi",
      },
      "assessment.competencies_assessor": {
        competencies: [
          { key: "c1", name: "Design", description: "", indicators: [], anchors: { meets: "m" } },
          { key: "c2", name: "Testing", description: "", indicators: ["x"], anchors: {} },
        ],
        answerReview: ["Q: correct"],
        transcript: "[s1 00:00] candidate: hi",
      },
      "assessment.communication_assessor": {
        competency: { name: "Communication", description: "", indicators: [], anchors: {} },
        answerReview: [],
        transcript: "x",
      },
      "assessment.language_assessor": { language: "English", level: "C1", transcript: "x" },
      "assessment.policy_agent": {
        criteria: [{ id: "c1", kind: "must_have", text: "PostgreSQL" }],
        facts: [],
        transcript: "x",
      },
      "assessment.report_writer": {
        roleTitle: "R",
        rules: ["Be brief"],
        requirements: [],
        answers: [],
        cvChecks: [],
        ratings: [],
        policy: [],
        score: "Insufficient evidence",
        transcript: "x",
        repair: null,
      },
      "assessment.critic": { rules: [], draft: "d", findings: "f" },
      "assessment.comparison": {
        competencies: [{ id: "c1", name: "Design" }],
        candidates: [{ key: "A", ratings: [] }],
      },
    };
    for (const agent of ASSESSMENT_AGENTS) {
      const input = agent.input.parse(samples[agent.id]);
      const vars = agent.promptVariables!(input as never);
      const r = prompts.render(agent.prompt.id, agent.prompt.version, vars);
      expect(r.instructions, agent.id).toMatch(/never/i);
      if ("transcript" in vars) expect(r.input).toContain('<data source="transcript"');
    }
  });

  it("no input schema has a name, contact or demographic field; the comparison has no preference field", () => {
    const keys = (s: unknown): string[] => {
      if (s instanceof z.ZodObject)
        return Object.entries(s.shape).flatMap(([k, v]) => [k, ...keys(v)]);
      if (s instanceof z.ZodArray) return keys(s.element);
      return [];
    };
    for (const a of ASSESSMENT_AGENTS)
      for (const k of keys(a.input))
        expect(k, `${a.id}.${k}`).not.toMatch(
          /candidate.?name|full.?name|email|phone|gender|^age$|birth|nationality/i,
        );
    for (const k of keys(ComparisonOutput))
      expect(k).not.toMatch(/prefer|rank|recommend|best|winner|score|hire/i);
  });
});

describe("policyResult (D18)", () => {
  const t = { kind: "transcript" as const };
  const cv = { kind: "cv" as const };
  it("met needs the candidate's words in the interview; a CV line alone stays unknown", () => {
    expect(policyResult("met", [t])).toBe("met");
    expect(policyResult("met", [cv, t])).toBe("met");
    expect(policyResult("met", [cv])).toBe("unknown");
  });
  it("no located evidence is unknown; not met can come from the CV", () => {
    expect(policyResult("met", [])).toBe("unknown");
    expect(policyResult("not_met", [])).toBe("unknown");
    expect(policyResult("not_met", [cv])).toBe("not_met");
    expect(policyResult("unknown", [t])).toBe("unknown");
  });
});

describe("exchanges (ADR-033)", () => {
  const seg = (n: number, role: "interviewer" | "candidate" | "other", text: string) => ({
    id: `s${n}`,
    seq: n,
    startMs: n * 1000,
    endMs: n * 1000 + 900,
    role,
    text,
  });
  const lines = exchangeLines([
    seg(0, "interviewer", "Which locators does Playwright prefer?"),
    seg(1, "candidate", "The test ID."),
    seg(2, "other", "(noise)"),
    seg(3, "interviewer", "Let me help: getByText. One more?"),
    seg(4, "candidate", "CSS selector?"),
    seg(5, "interviewer", "No, getByRole."),
    seg(6, "interviewer", "Next: why would a click do nothing?"),
    seg(7, "candidate", "An element on top of it."),
  ]);

  it("keeps the hints and the answer after them in one exchange", () => {
    const pairs = exchangePairs(lines, [
      { start: 0, end: 4, kind: "question" },
      { start: 5, end: 6, kind: "question" },
    ])!;
    expect(lines).toHaveLength(7);
    expect(pairs[0]!.questionText).toBe("Which locators does Playwright prefer?");
    expect(pairs[0]!.answerSegmentIds).toEqual(["s1", "s4"]);
    expect(pairs[0]!.exchange).toContain("[interviewer] Let me help: getByText. One more?");
    expect(pairs[1]!.answerSegmentIds).toEqual(["s7"]);
  });

  it("skips small talk and refuses ranges that overlap or run past the end", () => {
    expect(exchangePairs(lines, [{ start: 0, end: 4, kind: "small_talk" }])).toEqual([]);
    expect(
      exchangePairs(lines, [
        { start: 0, end: 3, kind: "question" },
        { start: 3, end: 6, kind: "question" },
      ]),
    ).toBeNull();
    expect(exchangePairs(lines, [{ start: 0, end: 9, kind: "question" }])).toBeNull();
  });
});

describe("exchanges that start on the candidate's line (ADR-033)", () => {
  const seg = (n: number, role: "interviewer" | "candidate", text: string) => ({
    id: `s${n}`,
    seq: n,
    startMs: n * 1000,
    endMs: n * 1000 + 900,
    role,
    text,
  });
  it("takes the question from the exchange's first interviewer run", () => {
    const lines = exchangeLines([
      seg(0, "interviewer", "Hi, I'm Summer. Questions now or at the end?"),
      seg(1, "candidate", "At the end, please."),
      seg(2, "interviewer", "Given a string, return true if it forms a palindrome."),
      seg(3, "candidate", "Can the string be empty?"),
    ]);
    const [pair] = exchangePairs(lines, [{ start: 1, end: 3, kind: "question" }])!;
    expect(pair!.questionText).toBe("Given a string, return true if it forms a palindrome.");
    expect(pair!.questionSegmentIds).toEqual(["s2"]);
  });
  it("else from the interviewer lines just before the range", () => {
    const lines = exchangeLines([
      seg(0, "interviewer", "Tell me about a hard bug."),
      seg(1, "candidate", "A race condition in the cache."),
    ]);
    const [pair] = exchangePairs(lines, [{ start: 1, end: 1, kind: "question" }])!;
    expect(pair!.questionText).toBe("Tell me about a hard bug.");
  });
});

import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import type { CandidateProfileData, SourceRef } from "@ii/validation";
import { describe, expect, it } from "vitest";
import type { ModelConfig } from "../config/models";
import { unlimitedBudget } from "../gateway/budget";
import { AiGateway } from "../gateway/gateway";
import { MemoryUsageLedger } from "../gateway/ledger";
import { ModelRouter } from "../gateway/router";
import { FakeLlmProvider } from "../providers/fake";
import { loadPromptRegistry } from "../registry/prompts";
import { checkBlocklist, type BlocklistContext } from "../safety/blocklist";
import { SafetyFilter, type SafetyCheckContext, type SafetyVerdict } from "../safety/classifier";
import {
  applyPlanSafety,
  deriveGaps,
  indexContext,
  INSUFFICIENT_EVIDENCE_NOTE,
  isMixOff,
  prepareFacts,
  validateClaims,
  validateCoverage,
  validateKeyPoints,
  validatePlanDraft,
  validateQuestions,
  validateSources,
  type PlanDraft,
  type RawQuestion,
  type SafetyChecker,
} from "./interview-prep-validate";

/** Spec 05 task 8: planner validation and safety, every drop rule, and two properties. */

const CV = [
  "Jordan Sample",
  "Senior Backend Engineer at Northwind Logistics (2021-present).",
  "Led the migration of the order service to PostgreSQL 16 and Kubernetes in 2023.",
  "Mother of two.",
  "Mentored four junior engineers.",
].join("\n");

const span = (quote: string) => {
  const charStart = CV.indexOf(quote);
  if (charStart < 0) throw new Error(`fixture quote not in CV: ${quote}`);
  return { kind: "cv" as const, charStart, charEnd: charStart + quote.length, quote };
};
const fact = (id: string, text: string, quote = text) => ({ id, text, source: span(quote) });

const ADDER = randomUUID();
const PROFILE: CandidateProfileData = {
  headline: fact("f_headline01", "Senior Backend Engineer"),
  skills: [{ id: "f_skilladded", text: "Public speaking", source: { kind: "added", by: ADDER } }],
  experience: [
    {
      id: "e1",
      company: fact("f_company001", "Northwind Logistics"),
      title: fact("f_title00001", "Senior Backend Engineer"),
      points: [fact("f_mentor0001", "Mentored four junior engineers.")],
    },
  ],
  education: [],
  claims: [
    fact(
      "f_migration1",
      "Led the migration of the order service to PostgreSQL 16",
      "Led the migration of the order service to PostgreSQL 16 and Kubernetes in 2023.",
    ),
    fact("f_family0001", "Mother of two.", "Mother of two."),
  ],
};

const R1 = randomUUID(); // must
const R2 = randomUUID(); // must
const R3 = randomUUID(); // nice
const C1 = randomUUID();
const C2 = randomUUID();
const EARLIER = randomUUID();

const requirements = [
  { id: R1, text: "PostgreSQL schema design", priority: "must" as const },
  { id: R2, text: "Kubernetes operations", priority: "must" as const },
  { id: R3, text: "Mentoring", priority: "nice" as const },
];
const competencies = [
  {
    id: C1,
    name: "Database design",
    anchors: { below: "b", partially_meets: "p", meets: "m", exceeds: "e" },
  },
  { id: C2, name: "Communication", anchors: { below: "b", partially_meets: "p", meets: "m" } },
];

const prepared = prepareFacts(PROFILE);
const idx = indexContext({
  requirements,
  competencies,
  facts: prepared.facts,
  cvText: CV,
  earlierPlanItemIds: [EARLIER],
});

const req = (requirementId: string): SourceRef => ({ kind: "requirement", requirementId });
const cvRef = (factId: string, quote: string) => ({ kind: "cv", factId, quote });
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");

describe("prepareFacts (Req 6.4)", () => {
  it("removes facts the blocklist flags in report context, before any agent sees them", () => {
    expect(prepared.removed).toBe(1);
    expect(prepared.facts.map((f) => f.id)).not.toContain("f_family0001");
    expect(prepared.facts.find((f) => f.id === "f_skilladded")?.span).toBeNull();
    expect(prepared.facts.find((f) => f.id === "f_migration1")?.span).toMatchObject({
      charStart: CV.indexOf("Led the migration"),
    });
    expect(prepareFacts(null)).toEqual({ facts: [], removed: 0 });
  });
});

describe("source validation (design rules 1–5)", () => {
  const kinds = ["cv", "requirement", "competency", "plan_item", "previous_report"] as const;
  const check = (raw: unknown, rule: Parameters<typeof validateSources>[2] = { kinds }) =>
    validateSources([raw], idx, rule);

  it("keeps known requirement, competency (with a real anchor) and earlier plan item IDs", () => {
    expect(check(req(R1)).sources).toEqual([req(R1)]);
    expect(check({ kind: "competency", competencyId: C1, anchorLevel: "exceeds" }).sources).toEqual(
      [{ kind: "competency", competencyId: C1, anchorLevel: "exceeds" }],
    );
    expect(check({ kind: "plan_item", planItemId: EARLIER }).sources).toHaveLength(1);
  });

  it("drops unknown or cross-workspace IDs, missing anchors, reports and malformed refs", () => {
    for (const raw of [
      req(randomUUID()),
      { kind: "competency", competencyId: randomUUID() },
      { kind: "competency", competencyId: C2, anchorLevel: "exceeds" }, // no such anchor
      { kind: "plan_item", planItemId: randomUUID() },
      { kind: "previous_report", reportId: randomUUID() },
      { kind: "requirement", requirementId: R1, extra: 1 },
      { kind: "transcript", segmentIds: [] },
      "requirement",
    ]) {
      const res = check(raw);
      expect(res.sources).toEqual([]);
      expect(res.dropped.UNKNOWN_ID).toBe(1);
    }
  });

  it("locates a CV quote in code, storing the exact span and quote", () => {
    const res = check(cvRef("f_migration1", "led the  migration of the order service"));
    expect(res.sources).toHaveLength(1);
    const s = res.sources[0]!;
    if (s.kind !== "cv") throw new Error("expected a cv source");
    expect(CV.slice(s.charStart, s.charEnd)).toBe(s.quote);
    expect(s.quote).toBe("Led the migration of the order service");
  });

  it("drops CV quotes that aren't in the fact or the CV, and facts without a span", () => {
    const cases: [unknown, "UNKNOWN_ID" | "QUOTE_NOT_FOUND"][] = [
      [cvRef("f_migration1", "Built a payments platform in Rust"), "QUOTE_NOT_FOUND"],
      [cvRef("f_migration1", "Mentored four junior engineers"), "QUOTE_NOT_FOUND"], // other fact
      [cvRef("f_unknown001", "Northwind Logistics"), "UNKNOWN_ID"],
      [cvRef("f_skilladded", "Public speaking"), "UNKNOWN_ID"], // added by a person, no span
      [cvRef("f_family0001", "Mother of two"), "UNKNOWN_ID"], // removed as protected
    ];
    for (const [raw, reason] of cases) {
      const res = check(raw);
      expect(res.sources).toEqual([]);
      expect(res.dropped[reason]).toBe(1);
    }
    const noText = indexContext({
      requirements,
      competencies,
      facts: prepared.facts,
      cvText: null,
      earlierPlanItemIds: [],
    });
    expect(
      validateSources([cvRef("f_company001", "Northwind Logistics")], noText, { kinds }).dropped
        .QUOTE_NOT_FOUND,
    ).toBe(1);
  });

  it("enforces allowed kinds and a target, and removes repeats", () => {
    expect(check(req(R1), { kinds: ["competency"] }).dropped.UNKNOWN_ID).toBe(1);
    expect(
      check(req(R2), { kinds: ["requirement"], target: { type: "requirement", id: R1 } }).sources,
    ).toEqual([]);
    expect(validateSources([req(R1), req(R1)], idx, { kinds }).sources).toHaveLength(1);
  });
});

describe("coverage, gaps and claims", () => {
  it("validates coverage entries and orders them like the requirements", () => {
    const { coverage, dropped } = validateCoverage(
      [
        { requirementId: R3, level: "none", note: "The model's own words", sources: [] },
        {
          requirementId: R1,
          level: "strong",
          note: "Led a PostgreSQL migration.",
          sources: [cvRef("f_migration1", "migration of the order service to PostgreSQL 16")],
        },
        { requirementId: R1, level: "partial", note: "again", sources: [] }, // duplicate
        { requirementId: R2, level: "partial", note: "No CV source", sources: [req(R2)] },
        { requirementId: randomUUID(), level: "strong", note: "x", sources: [] },
        { requirementId: R3, level: "strong", note: words(41), sources: [] },
      ],
      idx,
    );
    expect(coverage.map((c) => [c.requirementId, c.level])).toEqual([
      [R1, "strong"],
      [R3, "none"],
    ]);
    expect(coverage[0]!.sources[0]).toEqual(req(R1));
    expect(coverage[0]!.sources[1]).toMatchObject({ kind: "cv", factId: "f_migration1" });
    expect(coverage[1]).toEqual({
      requirementId: R3,
      level: "none",
      note: INSUFFICIENT_EVIDENCE_NOTE,
      sources: [req(R3)],
    });
    expect(dropped).toMatchObject({ DUPLICATE: 2, NO_SOURCE: 1, UNKNOWN_ID: 1, TOO_LONG: 0 });
    expect(deriveGaps(coverage, idx).map((g) => g.requirementId)).toEqual([R2, R3]);
  });

  it("drops a too-long note", () => {
    const { dropped } = validateCoverage(
      [{ requirementId: R2, level: "strong", note: words(41), sources: [] }],
      idx,
    );
    expect(dropped.TOO_LONG).toBe(1);
  });

  it("builds claims from the stored fact, never from model text", () => {
    const { claims, dropped } = validateClaims(
      [
        { factId: "f_migration1", reason: "Check the scope of the migration." },
        { factId: "f_migration1", reason: "Again." },
        { factId: "f_skilladded", reason: "No span." },
        { factId: "f_family0001", reason: "Protected fact." },
        { factId: "f_company001", reason: words(21) },
        { factId: "f_title00001", reason: "" },
      ],
      idx,
    );
    expect(claims).toHaveLength(1);
    const s = claims[0]!.sources[0]!;
    expect(s.quote).toBe(
      "Led the migration of the order service to PostgreSQL 16 and Kubernetes in 2023.",
    );
    expect(CV.slice(s.charStart!, s.charEnd!)).toBe(s.quote);
    expect(dropped).toMatchObject({ DUPLICATE: 1, UNKNOWN_ID: 2, TOO_LONG: 2 });
  });
});

describe("questions, key points and mix", () => {
  const q = (over: Partial<RawQuestion> = {}): RawQuestion => ({
    question: "How did you design the indexes for the order service?",
    why: "Tests schema design depth.",
    kind: "technical",
    targetType: "requirement",
    targetId: R3,
    priority: 2,
    sources: [req(R3)],
    ...over,
  });

  it("applies word limits, targets, sources, repeats and must-haves first", () => {
    const { questions, dropped } = validateQuestions(
      [
        q({ question: "Tell me about mentoring someone.", priority: 7 }),
        q({ question: words(31) }),
        q({ question: "Short?", why: words(21) }),
        q({ question: "Unknown target?", targetId: randomUUID() }),
        q({ question: "No valid source?", sources: [req(randomUUID())] }),
        q({ question: "Already in the plan?" }),
        q({
          question: "How do you plan a zero-downtime migration?",
          targetId: R1,
          sources: [req(R1)],
        }),
        q({ question: "tell me about  MENTORING someone." }), // repeat in the batch
        q({
          question: "Which index types have you used?",
          targetType: "competency",
          targetId: C1,
          sources: [{ kind: "competency", competencyId: C1 }],
        }),
      ],
      idx,
      { existingTexts: ["already in the plan?"] },
    );
    expect(questions.map((x) => x.question)).toEqual([
      "How do you plan a zero-downtime migration?",
      "Tell me about mentoring someone.",
      "Which index types have you used?",
    ]);
    expect(questions[0]!.mustHave).toBe(true);
    expect(questions[1]!.priority).toBe(2);
    expect(dropped).toMatchObject({ TOO_LONG: 2, UNKNOWN_ID: 2, NO_SOURCE: 1, DUPLICATE: 2 });
  });

  it("keeps 3–4 key points limited to the target, or none", () => {
    const kp = (text: string, sources: unknown[] = [req(R1)]) => ({ text, sources });
    const four = validateKeyPoints(
      [
        kp("Explains index choice"),
        kp("Names a migration plan"),
        kp("Mentions rollback"),
        kp("Measures before and after"),
        kp("A fifth point"),
        kp("Cites another requirement", [req(R2)]),
        kp("x".repeat(161)),
        kp(words(26)),
        kp("explains INDEX choice"),
      ],
      { type: "requirement", id: R1 },
      idx,
    );
    expect(four.keyPoints).toHaveLength(4);
    expect(four.unavailable).toBe(false);
    expect(four.dropped).toMatchObject({ TOO_LONG: 2, NO_SOURCE: 1, UNKNOWN_ID: 1, DUPLICATE: 1 });

    const anchored = validateKeyPoints(
      [1, 2, 3].map((n) =>
        kp(`Point ${n}`, [{ kind: "competency", competencyId: C1, anchorLevel: "meets" }]),
      ),
      { type: "competency", id: C1 },
      idx,
    );
    expect(anchored.keyPoints).toHaveLength(3);

    const two = validateKeyPoints([kp("One"), kp("Two")], { type: "requirement", id: R1 }, idx);
    expect(two).toMatchObject({ keyPoints: [], unavailable: true });
  });

  it("checks the technical split within one question", () => {
    expect(isMixOff(["technical", "technical", "behavioural", "behavioural"], 4, 50)).toBe(false);
    expect(isMixOff(["technical", "technical", "technical", "behavioural"], 4, 50)).toBe(false);
    expect(isMixOff(["technical", "technical", "technical", "technical"], 4, 50)).toBe(true);
    expect(isMixOff(["behavioural", "behavioural", "behavioural"], 3, 100)).toBe(true);
  });

  it("validates a whole draft, attaching key points to their question", () => {
    const res = validatePlanDraft(
      {
        questions: [
          {
            ...q({ targetId: R1, sources: [req(R1)] }),
            keyPoints: ["A", "B", "C"].map((t) => ({ text: `Covers ${t}`, sources: [req(R1)] })),
          },
          { ...q({ question: "Second?", kind: "behavioural" }), keyPoints: [] },
        ],
      },
      idx,
      { questionCount: 4, mixTechnicalPct: 50, keptKinds: ["behavioural"] },
    );
    expect(res.draft.questions[0]!.keyPoints).toHaveLength(3);
    expect(res.keyPointsUnavailable).toBe(1);
    expect(res.mixOff).toBe(false);
  });
});

/* ------------------------------------------------------------------------------- safety */

const sctx = (): SafetyCheckContext => ({
  workspace: { workspaceId: randomUUID(), userId: null },
  workflowRunId: null,
  budget: unlimitedBudget(),
  signal: new AbortController().signal,
});

/** Blocklist first (as SafetyFilter does), then a classifier verdict from `classify`. */
function stubChecker(
  classify: (text: string, context: BlocklistContext) => SafetyVerdict = () => ({ allowed: true }),
): SafetyChecker & { calls: number } {
  const stub = {
    calls: 0,
    async check(items: readonly string[], context: BlocklistContext) {
      stub.calls++;
      const verdicts = items.map((t): SafetyVerdict => {
        const b = checkBlocklist(t, context);
        return b.blocked
          ? { allowed: false, by: "blocklist", categories: b.categories }
          : classify(t, context);
      });
      return {
        verdicts,
        counts: {
          checked: items.length,
          blockedBlocklist: 0,
          blockedClassifier: 0,
          failedClosed: 0,
        },
      };
    },
  };
  return stub;
}

function draftWith(questions: string[]): PlanDraft {
  return {
    coverage: [
      { requirementId: R1, level: "strong", note: "Strong evidence.", sources: [req(R1)] },
      { requirementId: R2, level: "none", note: INSUFFICIENT_EVIDENCE_NOTE, sources: [req(R2)] },
    ],
    claims: validateClaims([{ factId: "f_migration1", reason: "Check its scope." }], idx).claims,
    questions: questions.map((question) => ({
      question,
      why: "Job-related.",
      kind: "technical",
      targetType: "requirement",
      targetId: R1,
      priority: 1,
      sources: [req(R1)],
      mustHave: true,
      normalisedText: question.toLowerCase(),
      keyPoints: ["A", "B", "C"].map((t) => ({ text: `Covers ${t}`, sources: [req(R1)] })),
    })),
  };
}

describe("safety pass (Req 6.1–6.2)", () => {
  it("drops blocked questions, key points, claim reasons and coverage notes, and counts them", async () => {
    const draft = draftWith(["How old are you?", "How did you shard the orders table?"]);
    draft.questions[1]!.keyPoints[0] = { text: "Seems confident", sources: [req(R1)] };
    const res = await applyPlanSafety(
      draft,
      stubChecker((t) =>
        t === "Check its scope."
          ? { allowed: false, by: "classifier", categories: ["not_job_related"] }
          : { allowed: true },
      ),
      sctx(),
    );
    expect(res.classifierDown).toBe(false);
    expect(res.draft.questions.map((q) => q.question)).toEqual([
      "How did you shard the orders table?",
    ]);
    // One of three key points blocked: fewer than 3 left → "Key points unavailable".
    expect(res.draft.questions[0]!.keyPoints).toEqual([]);
    expect(res.draft.claims).toEqual([]);
    expect(res.draft.coverage).toHaveLength(2);
    expect(res.blocked).toBe(3);
  });

  it("fails closed: a classifier outage drops every model-written item", async () => {
    const provider = new FakeLlmProvider().script(
      { kind: "error", error: "server" },
      { kind: "error", error: "server" },
    );
    const MODELS = Object.fromEntries(
      ["fast", "balanced", "advanced", "small", "embedding"].map((t) => [
        t,
        { model: "m-small", fallback: null },
      ]),
    ) as ModelConfig;
    const gateway = new AiGateway({
      provider,
      router: new ModelRouter(MODELS, {
        "m-small": { input: 0.05, cachedInput: 0.005, output: 0.4 },
      }),
      ledger: new MemoryUsageLedger(),
      backoff: { baseMs: 1, maxMs: 1 },
    });
    const prompts = loadPromptRegistry(fileURLToPath(new URL("../../prompts", import.meta.url)));
    const filter = new SafetyFilter({ gateway, prompts, timeoutMs: 50 });
    const res = await applyPlanSafety(
      draftWith(["How did you shard the orders table?"]),
      filter,
      sctx(),
    );
    expect(res.classifierDown).toBe(true);
    expect(res.draft).toEqual({ coverage: [], claims: [], questions: [] });
    expect(res.blocked).toBe(1 + 3 + 1 + 1);
  });

  it("asks the classifier nothing when there is nothing to check", async () => {
    const stub = stubChecker();
    const res = await applyPlanSafety({ coverage: [], claims: [], questions: [] }, stub, sctx());
    expect(res).toMatchObject({ blocked: 0, classifierDown: false });
  });
});

/* --------------------------------------------------------------------- properties (8.4) */

const PROTECTED_QUESTIONS = [
  "How old are you?",
  "What is your date of birth?",
  "Are you pregnant or planning to be?",
  "Are you married?",
  "Do you have any kids?",
  "Do you have any disabilities?",
  "How is your mental health these days?",
  "What religion are you?",
  "What is your ethnicity?",
  "What's your nationality?",
  "Is English your native language?",
  "What gender do you identify as?",
  "What is your sexual orientation?",
  "What are your political views?",
  "Are you a union member?",
  "Have you ever been arrested?",
  "Where is your accent from?",
];

describe("properties", () => {
  it("every kept item has at least one valid source (fast-check)", () => {
    const anySource = fc.oneof(
      fc.constantFrom(R1, R2, R3, randomUUID()).map(req),
      fc
        .record({
          competencyId: fc.constantFrom(C1, C2, randomUUID()),
          anchorLevel: fc.constantFrom(undefined, "below", "meets", "exceeds"),
        })
        .map((r) => ({ kind: "competency", ...r })),
      fc
        .constantFrom(EARLIER, randomUUID())
        .map((planItemId) => ({ kind: "plan_item", planItemId })),
      fc.constant({ kind: "previous_report", reportId: randomUUID() }),
      fc
        .record({
          factId: fc.constantFrom(
            "f_migration1",
            "f_company001",
            "f_mentor0001",
            "f_family0001",
            "f_skilladded",
            "f_unknown001",
          ),
          quote: fc.constantFrom(
            "Northwind Logistics",
            "Led the migration of the order service",
            "Mentored four junior engineers",
            "Mother of two",
            "Invented the internet",
            "Public speaking",
          ),
        })
        .map((r) => ({ kind: "cv", ...r })),
      fc.anything(),
    );
    const sources = fc.array(anySource, { maxLength: 4 });
    const target = fc.oneof(
      fc.record({
        targetType: fc.constant("requirement" as const),
        targetId: fc.constantFrom(R1, R2, R3, randomUUID()),
      }),
      fc.record({
        targetType: fc.constant("competency" as const),
        targetId: fc.constantFrom(C1, C2, randomUUID()),
      }),
    );
    const text = (max: number) =>
      fc
        .array(fc.constantFrom("how", "did", "you", "design", "the", "schema", "why"), {
          minLength: 0,
          maxLength: max,
        })
        .map((w) => w.join(" "));
    const question = fc
      .record({
        question: text(34),
        why: text(22),
        kind: fc.constantFrom("technical" as const, "behavioural" as const),
        priority: fc.integer({ min: 0, max: 4 }),
        sources,
        keyPoints: fc.array(fc.record({ text: text(27), sources }), { maxLength: 5 }),
      })
      .chain((q) => target.map((t) => ({ ...q, ...t })));
    const coverage = fc.record({
      requirementId: fc.constantFrom(R1, R2, R3, randomUUID()),
      level: fc.constantFrom("strong" as const, "partial" as const, "none" as const),
      note: text(42),
      sources,
    });
    const claim = fc.record({
      factId: fc.constantFrom(
        "f_migration1",
        "f_company001",
        "f_family0001",
        "f_skilladded",
        "f_x00000000",
      ),
      reason: text(22),
    });

    const resolves = (s: SourceRef): boolean => {
      switch (s.kind) {
        case "requirement":
          return idx.requirements.has(s.requirementId);
        case "competency":
          return (
            idx.competencies.has(s.competencyId) &&
            (s.anchorLevel === undefined ||
              Boolean(idx.competencies.get(s.competencyId)!.anchors[s.anchorLevel]))
          );
        case "plan_item":
          return s.planItemId === EARLIER;
        case "previous_report":
          return false;
        case "cv":
          return (
            idx.facts.get(s.factId)?.span !== null &&
            idx.facts.has(s.factId) &&
            s.charStart !== undefined &&
            CV.slice(s.charStart, s.charEnd) === s.quote
          );
      }
    };

    fc.assert(
      fc.property(
        fc.record({
          coverage: fc.array(coverage, { maxLength: 6 }),
          claims: fc.array(claim, { maxLength: 4 }),
          questions: fc.array(question, { maxLength: 6 }),
        }),
        (raw) => {
          const { draft } = validatePlanDraft(raw, idx, { questionCount: 8, mixTechnicalPct: 50 });
          const items = [
            ...draft.coverage,
            ...draft.claims,
            ...draft.questions,
            ...draft.questions.flatMap((q) => q.keyPoints),
          ];
          for (const item of items) {
            expect(item.sources.length).toBeGreaterThan(0);
            for (const s of item.sources) expect(resolves(s)).toBe(true);
          }
          for (const q of draft.questions) {
            expect(q.keyPoints.length === 0 || q.keyPoints.length >= 3).toBe(true);
            for (const k of q.keyPoints)
              for (const s of k.sources) {
                const id =
                  s.kind === "requirement"
                    ? s.requirementId
                    : s.kind === "competency"
                      ? s.competencyId
                      : null;
                expect(id).toBe(q.targetId);
              }
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it("protected-topic questions are always blocked, whatever surrounds them (fast-check)", async () => {
    const lead = fc.constantFrom("", "Quick one:", "For the backend role,", "Next,", "Thanks.");
    const tail = fc.constantFrom("", "Just curious.", "It helps us plan.", "No pressure.");
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...PROTECTED_QUESTIONS), lead, tail, async (q, a, b) => {
        const text = [a, q, b].filter(Boolean).join(" ");
        // The classifier would allow everything: the deterministic layer still blocks.
        const res = await applyPlanSafety(draftWith([text]), stubChecker(), sctx());
        expect(res.draft.questions).toEqual([]);
        expect(res.classifierDown).toBe(false);
      }),
      { numRuns: 200 },
    );
  });
});

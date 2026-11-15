import { countWords } from "@ii/shared";
import { KeyPoint, SourceRef, type ProfileFact } from "@ii/validation";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { checkBlocklist, normalise } from "../safety/blocklist";
import { mergePlanItems } from "./interview-prep-merge";
import { buildTemplateQuestions, type TemplateRequirement } from "./interview-prep-templates";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const requirements: TemplateRequirement[] = [
  { id: id(1), text: "Production experience with PostgreSQL", priority: "must" },
  { id: id(2), text: "TypeScript on the server", priority: "must" },
  { id: id(3), text: "GraphQL", priority: "nice" },
];

const cvFact = (factId: string, text: string, charStart: number): ProfileFact => ({
  id: factId,
  text,
  source: { kind: "cv", charStart, charEnd: charStart + text.length, quote: text },
});

const claims: ProfileFact[] = [
  cvFact("f_claim0001", "Led the migration of 40 services to PostgreSQL in 2023", 120),
  { id: "f_added0001", text: "Mentored juniors", source: { kind: "added", by: id(9) } },
];

describe("buildTemplateQuestions (Req 8.5)", () => {
  it("says the CV lacks evidence only when the CV was compared", () => {
    const { questions } = buildTemplateQuestions({
      requirements,
      coverage: [
        {
          requirementId: id(1),
          level: "none",
          note: "Not mentioned in the CV.",
          sources: [{ kind: "requirement", requirementId: id(1) }],
        },
      ],
      claims: [],
    });
    expect(questions[0]!.why).toBe("Must-have requirement without evidence in the CV.");
  });
  it("builds one per uncovered must-have and one per CV claim, labelled template", () => {
    const { questions, blocked } = buildTemplateQuestions({ requirements, coverage: [], claims });
    expect(blocked).toBe(0);
    expect(questions.map((q) => [q.targetId, q.kind, q.priority])).toEqual([
      [id(1), "technical", 1],
      [id(2), "technical", 1],
      [id(1), "behavioural", 2], // the claim shares "PostgreSQL" with requirement 1
    ]);
    for (const q of questions) {
      expect(q.origin).toBe("template");
      expect(q.keyPoints).toEqual([]);
      expect(q.normalisedText).toBe(normalise(q.question));
      expect(countWords(q.question)).toBeLessThanOrEqual(30);
      expect(countWords(q.why)).toBeLessThanOrEqual(20);
      expect(z.array(SourceRef).min(1).safeParse(q.sources).success).toBe(true);
      expect(z.array(KeyPoint).safeParse(q.keyPoints).success).toBe(true);
    }
    expect(questions[0]!.question).toBe(
      "This role needs “Production experience with PostgreSQL”. Can you walk me through a specific time you did this?",
    );
    expect(questions[0]!.sources).toEqual([{ kind: "requirement", requirementId: id(1) }]);
    // No coverage yet: the reason doesn't claim the CV lacks evidence.
    expect(questions[0]!.why).toBe(
      "Must-have requirement; the CV hasn't been compared with it yet.",
    );
    expect(questions[2]!.question).toContain("Your CV says “Led the migration of 40 services");
    expect(questions[2]!.sources).toEqual([
      {
        kind: "cv",
        factId: "f_claim0001",
        quote: claims[0]!.text,
        charStart: 120,
        charEnd: 120 + claims[0]!.text.length,
      },
    ]);
  });

  it("skips must-haves the stored coverage shows as covered, and nice-to-haves", () => {
    const src = (n: number) => [{ kind: "requirement" as const, requirementId: id(n) }];
    const { questions } = buildTemplateQuestions({
      requirements,
      coverage: [
        { requirementId: id(1), level: "strong", note: "", sources: src(1) },
        {
          requirementId: id(2),
          level: "none",
          note: "Insufficient evidence in the CV",
          sources: src(2),
        },
        { requirementId: id(3), level: "none", note: "", sources: src(3) },
      ],
      claims: [],
    });
    expect(questions.map((q) => q.targetId)).toEqual([id(2)]);
  });

  it("uses fixed wording from stored text only, cut to 30 words", () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const { questions } = buildTemplateQuestions({
      requirements: [{ id: id(4), text: long, priority: "must" }],
      coverage: [],
      claims: [cvFact("f_claimlong1", `${long} ${long}`, 0)],
    });
    expect(questions).toHaveLength(2);
    for (const q of questions) {
      expect(countWords(q.question)).toBe(30);
      expect(q.question).toContain("…”");
    }
    // The CV quote is cut to 400 characters and the span shrinks with it.
    const cv = questions[1]!.sources[0]!;
    expect(cv.kind === "cv" && [cv.quote.length, cv.charEnd]).toEqual([400, 400]);
  });

  it("drops any template the report blocklist flags (Req 8.5)", () => {
    const { questions, blocked } = buildTemplateQuestions({
      requirements: [
        { id: id(5), text: "Native English speaker", priority: "must" },
        { id: id(6), text: "Kubernetes", priority: "must" },
      ],
      coverage: [],
      claims: [cvFact("f_claimbad1", "Young and energetic team player", 10)],
    });
    expect(questions.map((q) => q.targetId)).toEqual([id(6)]);
    expect(blocked).toBe(2);
    for (const q of questions) expect(checkBlocklist(q.question, "report").blocked).toBe(false);
  });

  it("targets a claim at a competency when the role has no requirement, and skips it with neither", () => {
    const fact = cvFact("f_claimcomp1", "Shipped a payments API", 0);
    const withComp = buildTemplateQuestions({
      requirements: [],
      coverage: [],
      claims: [fact],
      competencies: [{ id: id(7), name: "API design" }],
    });
    expect(withComp.questions.map((q) => [q.targetType, q.targetId])).toEqual([
      ["competency", id(7)],
    ]);
    expect(
      buildTemplateQuestions({ requirements: [], coverage: [], claims: [fact] }).questions,
    ).toEqual([]);
  });

  it("merges with existing items without repeating them (`more` mode)", () => {
    const first = buildTemplateQuestions({ requirements, coverage: [], claims });
    const existing = first.questions.map((q, i) => ({
      id: `t${i}`,
      origin: q.origin,
      pinned: false,
      editedAt: null,
      deletedAt: null,
      normalisedText: q.normalisedText,
      targetId: q.targetId,
      sources: q.sources,
    }));
    const again = buildTemplateQuestions({ requirements, coverage: [], claims });
    const merged = mergePlanItems(existing, again.questions, { mode: "more", questionCount: 20 });
    expect(merged.add).toEqual([]);
    expect(merged.duplicates).toBe(3);
  });
});

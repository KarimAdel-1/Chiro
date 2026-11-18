import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import * as A from "./assessments";

/** Spec 03 task 1.4. */

const id = () => randomUUID();

describe("policy schemas", () => {
  const workspace = {
    coverageThreshold: 0.6,
    knockOuts: [{ id: id(), text: "Holds an AWS Solutions Architect certification" }],
    languages: [{ id: id(), language: "English", level: "C1" }],
    rules: [{ id: id(), text: "Ask about on-call experience for SRE roles" }],
    recruitersCanEdit: false,
    baseVersion: 0,
  };

  it("accepts a valid workspace policy", () => {
    expect(A.WorkspacePolicyInput.safeParse(workspace).success).toBe(true);
  });

  it("threshold: 10 % to 100 % in steps of 5 %", () => {
    for (const v of [0.1, 0.55, 0.6, 1])
      expect(A.CoverageThreshold.safeParse(v).success).toBe(true);
    for (const v of [0, 0.05, 0.62, 1.05])
      expect(A.CoverageThreshold.safeParse(v).success).toBe(false);
  });

  it("limits: knock-outs, languages, rules, duplicate IDs, CEFR levels, unknown keys", () => {
    const many = (n: number) =>
      Array.from({ length: n }, () => ({ id: id(), text: "A criterion" }));
    expect(A.WorkspacePolicyInput.safeParse({ ...workspace, knockOuts: many(11) }).success).toBe(
      false,
    );
    expect(A.WorkspacePolicyInput.safeParse({ ...workspace, rules: many(21) }).success).toBe(false);
    const dup = { id: id(), text: "Same criterion" };
    expect(A.WorkspacePolicyInput.safeParse({ ...workspace, rules: [dup, dup] }).success).toBe(
      false,
    );
    expect(
      A.WorkspacePolicyInput.safeParse({
        ...workspace,
        languages: [{ id: id(), language: "German", level: "native" }],
      }).success,
    ).toBe(false);
    expect(A.WorkspacePolicyInput.safeParse({ ...workspace, weights: {} }).success).toBe(false);
  });

  it("role policy: weights 1..10 per competency UUID; must-haves null or UUIDs", () => {
    const role = {
      weights: { [id()]: 3 },
      mustHaves: null,
      knockOuts: [],
      languages: [],
      rules: [],
      baseVersion: 2,
    };
    expect(A.RolePolicyInput.safeParse(role).success).toBe(true);
    expect(A.RolePolicyInput.safeParse({ ...role, weights: { [id()]: 0 } }).success).toBe(false);
    expect(A.RolePolicyInput.safeParse({ ...role, weights: { [id()]: 11 } }).success).toBe(false);
    expect(A.RolePolicyInput.safeParse({ ...role, weights: { "not-a-uuid": 2 } }).success).toBe(
      false,
    );
    expect(A.RolePolicyInput.safeParse({ ...role, mustHaves: [id()] }).success).toBe(true);
  });
});

describe("review requests", () => {
  it("a rating confirmation takes a level and an optional reason of 3..500 characters", () => {
    expect(A.ConfirmRating.safeParse({ level: "meets" }).success).toBe(true);
    expect(
      A.ConfirmRating.safeParse({ level: "not_assessed", reason: "No example given" }).success,
    ).toBe(true);
    expect(A.ConfirmRating.safeParse({ level: "great" }).success).toBe(false);
    expect(A.ConfirmRating.safeParse({ level: "meets", reason: "x" }).success).toBe(false);
  });

  it("comparison: 2 to 5 different applications", () => {
    const a = id();
    expect(A.ComparisonRequest.safeParse({ applicationIds: [a, id()] }).success).toBe(true);
    expect(A.ComparisonRequest.safeParse({ applicationIds: [a] }).success).toBe(false);
    expect(A.ComparisonRequest.safeParse({ applicationIds: [a, a] }).success).toBe(false);
    expect(
      A.ComparisonRequest.safeParse({ applicationIds: Array.from({ length: 6 }, id) }).success,
    ).toBe(false);
  });

  it("report items need text; evidence is a located transcript or CV quote", () => {
    const item = {
      text: "Explained partitioning with a concrete example.",
      evidence: [
        { kind: "transcript", segmentIds: [id()], quote: "we partitioned by month", atMs: 1200 },
      ],
    };
    expect(A.ReportItem.safeParse(item).success).toBe(true);
    expect(
      A.ReportItem.safeParse({
        ...item,
        evidence: [{ kind: "transcript", segmentIds: [], quote: "x", atMs: 0 }],
      }).success,
    ).toBe(false);
    expect(
      A.ReportItem.safeParse({
        ...item,
        evidence: [{ kind: "cv", factId: "f_ab12cd34", quote: "Led" }],
      }).success,
    ).toBe(true);
  });
});

/** Every key of every Zod object in the module, recursively. */
function keysOf(schema: unknown, seen = new Set<unknown>()): string[] {
  if (!schema || typeof schema !== "object" || seen.has(schema)) return [];
  seen.add(schema);
  const s = schema as z.ZodType & {
    shape?: Record<string, unknown>;
    def?: Record<string, unknown>;
  };
  const out: string[] = [];
  if (s instanceof z.ZodObject) {
    for (const [k, v] of Object.entries(s.shape)) out.push(k, ...keysOf(v, seen));
  }
  const def = (s as { def?: Record<string, unknown> }).def;
  if (def)
    for (const v of Object.values(def)) {
      if (Array.isArray(v)) for (const x of v) out.push(...keysOf(x, seen));
      else if (v && typeof v === "object") out.push(...keysOf(v, seen));
    }
  return out;
}

describe("no score, ranking, recommendation or hire field (Req 6.6, 8.2)", () => {
  it("in any assessment schema", () => {
    const keys = Object.values(A).flatMap((v) => (v instanceof z.ZodType ? keysOf(v) : []));
    expect(keys.length).toBeGreaterThan(20);
    for (const k of keys)
      expect(k, k).not.toMatch(/score|rank|recommend|hire|prefer|winner|best|shortlist|reject/i);
  });
});

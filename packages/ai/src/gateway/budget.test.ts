import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isAiError } from "../errors";
import { BudgetHandle } from "./budget";
import { costMicros, estimateCostMicros, estimateInputTokens, usdToMicros } from "./cost";

const amount = (costMicros: number, inputTokens = 0, outputTokens = 0) => ({
  costMicros,
  inputTokens,
  outputTokens,
});

describe("BudgetHandle", () => {
  it("refuses a reservation over the limit without reserving anything (Req 2.4)", () => {
    const b = new BudgetHandle({ maxCostMicros: 100 });
    const r = b.reserve(amount(60));
    let err: unknown;
    try {
      b.reserve(amount(50));
    } catch (e) {
      err = e;
    }
    expect(isAiError(err, "BUDGET_EXCEEDED")).toBe(true);
    expect(b.reservedMicros).toBe(60);
    r.settle(amount(20));
    expect(b.spentMicros).toBe(20);
    expect(b.remainingMicros).toBe(80);
    expect(() => b.reserve(amount(50))).not.toThrow();
  });

  it("starts from what the run already spent (resume)", () => {
    const b = new BudgetHandle({ maxCostMicros: 100 }, { costMicros: 90 });
    expect(b.remainingMicros).toBe(10);
    expect(() => b.reserve(amount(11))).toThrow(/budget/);
  });

  it("enforces token limits as well as cost", () => {
    const b = new BudgetHandle({ maxCostMicros: 1_000, maxInputTokens: 100, maxOutputTokens: 10 });
    expect(() => b.reserve(amount(1, 101, 0))).toThrow();
    expect(() => b.reserve(amount(1, 0, 11))).toThrow();
    expect(() => b.reserve(amount(1, 100, 10))).not.toThrow();
  });

  it("child budgets draw on the parent, and the tighter one refuses", () => {
    const run = new BudgetHandle({ maxCostMicros: 100 }, {}, null, "workflow");
    const a = run.child({ maxCostMicros: 70 }, "agent A");
    const b = run.child({ maxCostMicros: 70 }, "agent B");
    a.reserve(amount(60)).settle(amount(60));
    expect(run.spentMicros).toBe(60);
    expect(b.remainingMicros).toBe(40);
    let err: unknown;
    try {
      b.reserve(amount(50));
    } catch (e) {
      err = e;
    }
    expect(isAiError(err, "BUDGET_EXCEEDED") && err.details?.budget).toBe("workflow");
    expect(() => a.reserve(amount(11))).toThrow(/agent A/);
  });

  it("settle and release are idempotent", () => {
    const b = new BudgetHandle({ maxCostMicros: 100 });
    const r = b.reserve(amount(40));
    r.settle(amount(10));
    r.settle(amount(10));
    r.release();
    expect(b.spentMicros).toBe(10);
    expect(b.reservedMicros).toBe(0);
  });

  it("rejects non-integer amounts", () => {
    const b = new BudgetHandle({ maxCostMicros: 100 });
    expect(() => b.reserve(amount(1.5))).toThrow(TypeError);
    expect(() => new BudgetHandle({ maxCostMicros: -1 })).toThrow(TypeError);
  });

  /**
   * Property (hackathon.md "budget guard"): under any interleaving of reservations, settlements
   * and releases, across a parent and two children, spend never exceeds any limit as long as each
   * call costs no more than its reserved estimate (the gateway's estimate is the worst case).
   */
  it("property: spend never exceeds the limit under random call sequences", () => {
    const op = fc.oneof(
      fc.record({
        kind: fc.constant("reserve" as const),
        who: fc.integer({ min: 0, max: 2 }),
        est: fc.integer({ min: 0, max: 400 }),
      }),
      fc.record({
        kind: fc.constant("settle" as const),
        pick: fc.nat(),
        frac: fc.double({ min: 0, max: 1, noNaN: true }),
      }),
      fc.record({ kind: fc.constant("release" as const), pick: fc.nat() }),
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2_000 }),
        fc.integer({ min: 0, max: 1_500 }),
        fc.integer({ min: 0, max: 1_500 }),
        fc.array(op, { maxLength: 80 }),
        (rootLimit, aLimit, bLimit, ops) => {
          const root = new BudgetHandle({ maxCostMicros: rootLimit });
          const kids = [
            root,
            root.child({ maxCostMicros: aLimit }),
            root.child({ maxCostMicros: bLimit }),
          ];
          const open: { r: ReturnType<BudgetHandle["reserve"]>; est: number }[] = [];
          for (const o of ops) {
            if (o.kind === "reserve") {
              try {
                open.push({ r: kids[o.who]!.reserve(amount(o.est)), est: o.est });
              } catch (e) {
                if (!isAiError(e, "BUDGET_EXCEEDED")) throw e;
              }
            } else if (open.length) {
              const [x] = open.splice(o.pick % open.length, 1);
              if (o.kind === "settle") x!.r.settle(amount(Math.floor(x!.est * o.frac)));
              else x!.r.release();
            }
            for (const [h, limit] of [
              [root, rootLimit],
              [kids[1]!, aLimit],
              [kids[2]!, bLimit],
            ] as const) {
              if (h.spentMicros + h.reservedMicros > limit) return false;
            }
          }
          for (const x of open) x.r.settle(amount(x.est));
          return (
            root.spentMicros <= rootLimit &&
            kids[1]!.spentMicros <= aLimit &&
            kids[2]!.spentMicros <= bLimit
          );
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe("cost", () => {
  const price = { input: 2, cachedInput: 0.5, output: 10 }; // USD per 1M = µ$ per token

  it("bills cached input at the cached price and rounds up", () => {
    expect(
      costMicros(
        { inputTokens: 1_000, cachedInputTokens: 400, cacheWriteTokens: 0, outputTokens: 100 },
        price,
      ),
    ).toBe(600 * 2 + 400 * 0.5 + 100 * 10);
    expect(
      costMicros(
        { inputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, outputTokens: 0 },
        { input: 0.3, cachedInput: 0, output: 0 },
      ),
    ).toBe(1);
  });

  it("never counts more cached tokens than input tokens", () => {
    expect(
      costMicros(
        { inputTokens: 10, cachedInputTokens: 50, cacheWriteTokens: 0, outputTokens: 0 },
        price,
      ),
    ).toBe(5);
  });

  it("estimates input generously and the worst-case cost", () => {
    const text = "word ".repeat(400); // 2,000 chars ≈ 500 real tokens
    const est = estimateInputTokens({
      instructions: text,
      messages: [{ role: "user", content: text }],
    });
    expect(est).toBeGreaterThanOrEqual(1_300);
    expect(estimateCostMicros(est, 200, price)).toBe(est * 2 + 200 * 10);
  });

  it("converts USD to micro-dollars", () => {
    expect(usdToMicros(0.1)).toBe(100_000);
    expect(usdToMicros(0.0000014)).toBe(1);
  });
});

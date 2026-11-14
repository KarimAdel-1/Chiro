import { AiError } from "../errors";

/**
 * In-memory budget guard for one run (design.md "Budgets"). A workflow run gets a root handle
 * seeded from its budget minus what its ledger already shows (correct after resume); each agent
 * run gets a child with its own limits. Reserving on a child also reserves on every ancestor, so
 * parallel agents share the workflow budget.
 *
 * Every call reserves its worst-case estimate *before* contacting the provider and settles to the
 * actual cost afterwards. Reservation is synchronous, so concurrent calls can't both pass the
 * check against the same remaining amount. When actual costs don't exceed their estimates (the
 * gateway's estimate is deliberately pessimistic), total spend never exceeds the limit.
 */

export type BudgetLimits = {
  /** Integer micro-dollars. */
  maxCostMicros: number;
  maxInputTokens?: number;
  maxOutputTokens?: number;
};

export type BudgetAmount = { costMicros: number; inputTokens: number; outputTokens: number };

const ZERO: BudgetAmount = { costMicros: 0, inputTokens: 0, outputTokens: 0 };

export type Reservation = {
  /** Replace the reserved estimate with what the call really used. Idempotent. */
  settle(actual: BudgetAmount): void;
  /** Release the estimate without spending (the call never reached the provider). */
  release(): void;
};

export class BudgetHandle {
  private spent: BudgetAmount;
  private reserved: BudgetAmount = { ...ZERO };

  constructor(
    readonly limits: BudgetLimits,
    alreadySpent: Partial<BudgetAmount> = {},
    private readonly parent: BudgetHandle | null = null,
    readonly label = "run",
  ) {
    for (const [k, v] of Object.entries(limits)) {
      if (v !== undefined && (!Number.isInteger(v) || v < 0)) {
        throw new TypeError(`budget limit ${k} must be a non-negative integer`);
      }
    }
    this.spent = { ...ZERO, ...alreadySpent };
  }

  /** A child budget (e.g. one agent run) that also draws on this one. */
  child(limits: BudgetLimits, label = "agent"): BudgetHandle {
    return new BudgetHandle(limits, {}, this, label);
  }

  get spentMicros(): number {
    return this.spent.costMicros;
  }

  get reservedMicros(): number {
    return this.reserved.costMicros;
  }

  /** What can still be reserved here and in every ancestor. */
  get remainingMicros(): number {
    const own = this.limits.maxCostMicros - this.spent.costMicros - this.reserved.costMicros;
    return Math.max(0, Math.min(own, this.parent ? this.parent.remainingMicros : own));
  }

  /** This handle and its ancestors. */
  private chain(): BudgetHandle[] {
    return this.parent ? [this, ...this.parent.chain()] : [this];
  }

  /** The first handle in the chain that couldn't take `amount`, or null if all can. */
  private refusal(amount: BudgetAmount): BudgetHandle | null {
    const used = (k: keyof BudgetAmount) => this.spent[k] + this.reserved[k] + amount[k];
    const over =
      used("costMicros") > this.limits.maxCostMicros ||
      (this.limits.maxInputTokens !== undefined &&
        used("inputTokens") > this.limits.maxInputTokens) ||
      (this.limits.maxOutputTokens !== undefined &&
        used("outputTokens") > this.limits.maxOutputTokens);
    if (over) return this;
    return this.parent ? this.parent.refusal(amount) : null;
  }

  /**
   * Reserve `estimate` on this handle and its ancestors, or throw `BUDGET_EXCEEDED` (Req 2.4)
   * without reserving anything.
   */
  reserve(estimate: BudgetAmount): Reservation {
    for (const v of Object.values(estimate)) {
      if (!Number.isInteger(v) || v < 0)
        throw new TypeError("budget amounts must be non-negative integers");
    }
    const refused = this.refusal(estimate);
    if (refused) {
      throw new AiError("BUDGET_EXCEEDED", `The ${refused.label} budget doesn't allow this call.`, {
        budget: refused.label,
        estimateMicros: estimate.costMicros,
        remainingMicros: refused.remainingMicros,
      });
    }
    const chain = this.chain();
    for (const h of chain) add(h.reserved, estimate, 1);
    let open = true;
    return {
      settle: (actual) => {
        if (!open) return;
        open = false;
        for (const h of chain) {
          add(h.reserved, estimate, -1);
          add(h.spent, actual, 1);
        }
      },
      release: () => {
        if (!open) return;
        open = false;
        for (const h of chain) add(h.reserved, estimate, -1);
      },
    };
  }
}

function add(target: BudgetAmount, amount: BudgetAmount, sign: 1 | -1): void {
  target.costMicros += sign * amount.costMicros;
  target.inputTokens += sign * amount.inputTokens;
  target.outputTokens += sign * amount.outputTokens;
}

/** An effectively unlimited budget for calls outside a workflow (still recorded in the ledger). */
export function unlimitedBudget(label = "call"): BudgetHandle {
  return new BudgetHandle({ maxCostMicros: Number.MAX_SAFE_INTEGER }, {}, null, label);
}

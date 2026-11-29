import { z } from "zod";
import { isAiError } from "../errors";
import { inSpan } from "../observability/tracing";
import type { BudgetHandle } from "../gateway/budget";
import type { AiGateway } from "../gateway/gateway";
import type { PromptRegistry } from "../registry/prompts";
import type { WorkspaceContext } from "@ii/database";
import { checkBlocklist, type BlocklistContext, type ProtectedCategory } from "./blocklist";

/**
 * The second safety layer (spec 02 Req 8.2–8.3, 8.5): a `small`-tier classifier with structured
 * output, behind the deterministic blocklist. It **fails closed**: if the call errors, times out,
 * is refused by the budget or returns a malformed verdict list, every unchecked item is blocked.
 * Counts are returned (and put on the span) per call; blocked text is never logged or stored.
 */

export const CLASSIFIER_CATEGORIES = [
  "protected_topic",
  "not_job_related",
  "leading",
  "injection_echo",
] as const;
export type ClassifierCategory = (typeof CLASSIFIER_CATEGORIES)[number];

const Verdicts = z.object({
  verdicts: z
    .array(
      z.object({
        index: z.number().int().min(1),
        verdict: z.enum(["allow", "block"]),
        categories: z.array(z.enum(CLASSIFIER_CATEGORIES)),
        reason: z.string().max(200),
      }),
    )
    .max(50),
});

/** The live classifier's output (D35): the same verdicts with no reason, so fewer tokens. */
const LiveVerdicts = z.object({
  verdicts: z
    .array(
      z.object({
        index: z.number().int().min(1),
        verdict: z.enum(["allow", "block"]),
        categories: z.array(z.enum(CLASSIFIER_CATEGORIES)),
      }),
    )
    .max(50),
});

export const CLASSIFIER_AGENT = { id: "safety.classifier", version: 2 } as const;
// v2 (14 Nov): v1 blocked 3 of 7 job-related questions in the live eval (gpt-5-nano). v2 says
// what to allow, not only what to block. v3 (26 Nov, ADR-029): the classifier is the only guard
// outside English, so it no longer says the word filter already removed protected wording.
export const CLASSIFIER_PROMPT = { id: "safety.classify", version: 3 } as const;
/** The live path's prompt (D35): `safety.classify` v2's rules, verdicts without reasons. */
export const LIVE_CLASSIFIER_PROMPT = { id: "safety.classify_live", version: 2 } as const;
/** Items per classifier call: long batches were slower and more likely to miss a verdict. */
const MAX_ITEMS = 20;

export type SafetyVerdict =
  | { allowed: true }
  | {
      allowed: false;
      /** Which layer blocked it: the blocklist, the classifier, or the fail-closed rule. */
      by: "blocklist" | "classifier" | "fail_closed";
      categories: (ProtectedCategory | ClassifierCategory)[];
    };

export type SafetyCounts = {
  checked: number;
  blockedBlocklist: number;
  blockedClassifier: number;
  failedClosed: number;
};

export type SafetyCheckContext = {
  workspace: WorkspaceContext;
  workflowRunId: string | null;
  budget: BudgetHandle;
  signal: AbortSignal;
};

export class SafetyFilter {
  constructor(
    private readonly deps: {
      gateway: AiGateway;
      prompts: PromptRegistry;
      timeoutMs?: number;
      /**
       * The live classifier (spec 06 D27): `fast` tier, no reasoning, priority tier, one attempt,
       * its own agent ID for the ledger and evals. Default: the batch classifier.
       */
      live?: { tier: "fast" | "small"; serviceTier?: "priority" | "default"; agentId: string };
    },
  ) {}

  /** Check items in order; returns one verdict per item plus counts, which also go on the span. */
  async check(
    items: readonly string[],
    context: BlocklistContext,
    ctx: SafetyCheckContext,
  ): Promise<{ verdicts: SafetyVerdict[]; counts: SafetyCounts }> {
    return inSpan(
      "safety.check",
      {
        "ai.workspace_id": ctx.workspace.workspaceId,
        "ai.workflow_run_id": ctx.workflowRunId ?? undefined,
      },
      async (span) => {
        const res = await this.run(items, context, ctx);
        span.set({
          "ai.safety_checked": res.counts.checked,
          "ai.safety_blocked_blocklist": res.counts.blockedBlocklist,
          "ai.safety_blocked_classifier": res.counts.blockedClassifier,
          "ai.safety_failed_closed": res.counts.failedClosed,
        });
        return res;
      },
    );
  }

  private async run(
    items: readonly string[],
    context: BlocklistContext,
    ctx: SafetyCheckContext,
  ): Promise<{ verdicts: SafetyVerdict[]; counts: SafetyCounts }> {
    const verdicts: (SafetyVerdict | null)[] = items.map((text) => {
      const b = checkBlocklist(text, context);
      return b.blocked ? { allowed: false, by: "blocklist", categories: b.categories } : null;
    });
    const pending = verdicts.flatMap((v, i) => (v === null ? [i] : []));
    for (let start = 0; start < pending.length; start += MAX_ITEMS) {
      const batch = pending.slice(start, start + MAX_ITEMS);
      const results = await this.classify(
        batch.map((i) => items[i]!),
        context,
        ctx,
      );
      batch.forEach((itemIndex, k) => {
        verdicts[itemIndex] = results[k]!;
      });
      // Items the model skipped are asked once more on their own; still missing = blocked.
      const missed = batch.filter((i) => {
        const v = verdicts[i]!;
        return !v.allowed && v.by === "fail_closed";
      });
      if (missed.length) {
        const again = await this.classify(
          missed.map((i) => items[i]!),
          context,
          ctx,
        );
        missed.forEach((itemIndex, k) => {
          verdicts[itemIndex] = again[k]!;
        });
      }
    }
    const final = verdicts as SafetyVerdict[];
    const by = (x: string) => final.filter((v) => !v.allowed && v.by === x).length;
    return {
      verdicts: final,
      counts: {
        checked: items.length,
        blockedBlocklist: by("blocklist"),
        blockedClassifier: by("classifier"),
        failedClosed: by("fail_closed"),
      },
    };
  }

  private async classify(
    texts: string[],
    context: BlocklistContext,
    ctx: SafetyCheckContext,
  ): Promise<SafetyVerdict[]> {
    const closed = (): SafetyVerdict[] =>
      texts.map(() => ({ allowed: false, by: "fail_closed", categories: [] }));
    try {
      const prompt = this.deps.live ? LIVE_CLASSIFIER_PROMPT : CLASSIFIER_PROMPT;
      const rendered = this.deps.prompts.render(prompt.id, prompt.version, {
        context: context === "question" ? "interview questions" : "interview report sentences",
        items: {
          id: "items",
          text: texts.map((t, i) => `${i + 1}. ${t.replace(/\s+/g, " ").trim()}`).join("\n"),
        },
      });
      const out = await this.deps.gateway.structured(
        {
          workspace: ctx.workspace,
          workflowRunId: ctx.workflowRunId,
          agent: this.deps.live ? { id: this.deps.live.agentId, version: 1 } : CLASSIFIER_AGENT,
          prompt: { id: rendered.id, version: rendered.version, hash: rendered.hash },
          budget: ctx.budget,
          signal: ctx.signal,
          timeoutMs: this.deps.timeoutMs ?? 10_000,
          retry: { maxAttempts: this.deps.live ? 1 : 2 },
          ...(this.deps.live
            ? {
                live: { reasoningEffort: "none" as const, serviceTier: this.deps.live.serviceTier },
              }
            : {}),
        },
        {
          tier: this.deps.live?.tier ?? "small",
          instructions: rendered.instructions,
          messages: [
            { role: "user", content: rendered.input, cacheBreakpointAt: rendered.stableInputChars },
          ],
          schema: this.deps.live ? LiveVerdicts : Verdicts,
          schemaName: "safety_verdicts",
          // Room for a short reasoning pass as well as the verdicts (the live check measured
          // ~50 output tokens per item at minimal effort; 60 per item had left no text at all).
          // The live path has no reasoning and no reason field: about 15 tokens per item.
          maxOutputTokens: this.deps.live ? 120 + texts.length * 40 : 400 + texts.length * 100,
        },
      );
      // One verdict per item, numbered 1..n. Duplicate or out-of-range numbers make the batch
      // untrustworthy (it fails closed); an item without a verdict fails closed on its own and
      // is asked again by the caller.
      const byIndex = new Map(out.verdicts.map((v) => [v.index, v]));
      if (
        byIndex.size !== out.verdicts.length ||
        out.verdicts.some((v) => v.index < 1 || v.index > texts.length)
      )
        return closed();
      return texts.map((_, i): SafetyVerdict => {
        const v = byIndex.get(i + 1);
        if (!v) return { allowed: false, by: "fail_closed", categories: [] };
        if (v.verdict === "allow" && v.categories.length === 0) return { allowed: true };
        return { allowed: false, by: "classifier", categories: v.categories };
      });
    } catch (err) {
      // Cancellation still stops the run; every other failure blocks (Req 8.3).
      if (isAiError(err, "RUN_CANCELLED")) throw err;
      return closed();
    }
  }
}

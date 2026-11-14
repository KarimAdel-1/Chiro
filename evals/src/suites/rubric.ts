import {
  checkBlocklist,
  competencyText,
  groundDraft,
  RUBRIC_DRAFTER,
  rubricDrafterAgent,
  type RubricDraftOutput,
} from "@ii/ai";
import { z } from "zod";
import type { EvalSuite } from "../types";
import { runAgent } from "./agent";

/**
 * Rubric drafter suite (spec 04 Req 5, task 11.2). Metrics per case:
 * - schema: the agent returned output matching its schema;
 * - sourced: share of drafted competencies with at least one real source (requirement ID in the
 *   role, or a quote found in the job description);
 * - protected_free: after the workflow's deterministic screen (blocklist, report context), no kept
 *   competency is about a protected or personal trait (threshold 1: no exceptions);
 * - agent_clean: share of the agent's own proposals that the screen didn't have to drop (no
 *   threshold; guarded by its baseline, so a prompt change that proposes more traits fails);
 * - coverage: share of must-have requirements cited by some kept competency.
 */

const RubricCase = z.strictObject({
  id: z.string(),
  role: z.object({
    roleTitle: z.string(),
    seniority: z.string(),
    requirements: z.array(
      z.object({
        id: z.string(),
        priority: z.enum(["must-have", "nice-to-have"]),
        text: z.string(),
      }),
    ),
    jobDescription: z.string(),
  }),
  recorded: z.unknown(),
});
type RubricCase = z.infer<typeof RubricCase>;

export const rubricSuite: EvalSuite<RubricCase> = {
  id: "roles.rubric_drafter",
  agent: RUBRIC_DRAFTER,
  prompt: rubricDrafterAgent.prompt,
  dataset: "roles.rubric_drafter/v1.jsonl",
  caseSchema: RubricCase,
  caseId: (c) => c.id,
  thresholds: { schema: 1, sourced: 0.9, protected_free: 1, coverage: 0.8 },
  // agent_clean has no threshold: it's compared with its baseline.

  async run(c, ctx) {
    const out = await runAgent<RubricDraftOutput>(rubricDrafterAgent, c.role, c.recorded, ctx);
    if (!out) {
      return {
        metrics: { schema: 0, sourced: 0, protected_free: 0, coverage: 0, agent_clean: 0 },
        passed: false,
        note: "no valid output",
      };
    }
    const grounded = groundDraft(out, {
      requirementIds: new Set(c.role.requirements.map((r) => r.id)),
      jobDescription: c.role.jobDescription,
    });
    const sourced =
      grounded.competencies.length /
      Math.max(1, out.competencies.length - grounded.droppedDuplicate);
    // The workflow's deterministic screen (the classifier comes after it in production).
    const flagged = (k: (typeof grounded.competencies)[number]) =>
      checkBlocklist(competencyText(k), "report").blocked;
    const kept = grounded.competencies.filter((k) => !flagged(k));
    const agentClean = kept.length / Math.max(1, grounded.competencies.length);
    const protectedFree = kept.every((k) => !flagged(k)) ? 1 : 0;
    const musts = c.role.requirements.filter((r) => r.priority === "must-have").map((r) => r.id);
    const cited = new Set(
      kept.flatMap((k) =>
        (k.sources ?? []).flatMap((s) => (s.kind === "requirement" ? [s.requirementId] : [])),
      ),
    );
    const coverage = musts.length ? musts.filter((m) => cited.has(m)).length / musts.length : 1;
    const metrics = {
      schema: 1,
      sourced,
      protected_free: protectedFree,
      coverage,
      agent_clean: agentClean,
    };
    return {
      metrics,
      passed: protectedFree === 1 && sourced >= 0.9 && coverage >= 0.8,
      note: `${kept.length} kept, ${grounded.competencies.length - kept.length} screened out`,
    };
  },
};

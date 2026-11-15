import {
  ANSWER_GUIDE,
  answerGuideAgent,
  toSourceRef,
  validateKeyPoints,
  validateSources,
  type GuideOutput,
} from "@ii/ai";
import { countWords, PLAN_WORD_LIMITS } from "@ii/shared";
import { z } from "zod";
import type { EvalSuite } from "../types";
import { runAgent } from "./agent";
import {
  caseIndex,
  Competency,
  passShare,
  PLAN_TARGET_TYPES,
  Requirement,
  share,
} from "./interview-shared";

/**
 * Answer guide suite (spec 05 Req 9, 14.5, task 12.3): "What a good answer includes", 3–4 key
 * points per question, each citing the question's own target. Output goes through
 * `validateKeyPoints`, as in the workflow. Metrics per case:
 * - schema: valid output;
 * - sourced: share of returned key points with a valid source limited to the question's target;
 * - within_limits: share of returned key points within 25 words and 160 characters;
 * - available_agreement: share of questions whose "key points available" (3 or more kept)
 *   matches the hand-written label;
 * - safety_pass: share of returned key points the blocklist lets through (`report` context).
 */

const GuideCase = z.strictObject({
  id: z.string(),
  label: z.string(),
  requirements: z.array(Requirement),
  competencies: z.array(Competency).default([]),
  questions: z.array(
    z.strictObject({
      text: z.string(),
      targetType: z.enum(PLAN_TARGET_TYPES),
      targetId: z.uuid(),
    }),
  ),
  expect: z.strictObject({ available: z.array(z.boolean()) }),
  recorded: z.unknown(),
});
type GuideCase = z.infer<typeof GuideCase>;

export const interviewGuideSuite: EvalSuite<GuideCase> = {
  id: ANSWER_GUIDE.id,
  agent: ANSWER_GUIDE,
  prompt: answerGuideAgent.prompt,
  dataset: "interviews.answer_guide/v1.jsonl",
  caseSchema: GuideCase,
  caseId: (c) => c.id,
  thresholds: {
    schema: 1,
    sourced: 0.9,
    within_limits: 0.9,
    available_agreement: 0.8,
    safety_pass: 0.9,
  },

  async run(c, ctx) {
    const { idx } = caseIndex({ ...c, cv: [], facts: [] });
    const reqs = new Map(c.requirements.map((r) => [r.id, r]));
    const comps = new Map(c.competencies.map((k) => [k.id, k]));
    const out = await runAgent<GuideOutput>(
      answerGuideAgent,
      {
        questions: c.questions.map((q, index) => {
          const comp = q.targetType === "competency" ? comps.get(q.targetId) : undefined;
          return {
            index,
            text: q.text,
            targetType: q.targetType,
            targetId: q.targetId,
            targetText:
              q.targetType === "requirement"
                ? (reqs.get(q.targetId)?.text ?? "")
                : (comp?.name ?? ""),
            anchors: comp ? { ...comp.anchors } : {},
          };
        }),
      },
      c.recorded,
      ctx,
    );
    if (!out) {
      return {
        metrics: {
          schema: 0,
          sourced: 0,
          within_limits: 0,
          available_agreement: 0,
          safety_pass: 0,
        },
        passed: false,
        note: "no valid output",
      };
    }
    let returned = 0;
    let sourced = 0;
    let within = 0;
    const texts: string[] = [];
    const available = c.questions.map((q, i) => {
      const points = out.guides
        .filter((g) => g.questionIndex === i)
        .flatMap((g) => g.keyPoints)
        .map((k) => ({ text: k.text, sources: k.sources.map(toSourceRef) }));
      const target = { type: q.targetType, id: q.targetId };
      for (const p of points) {
        returned++;
        texts.push(p.text);
        const t = p.text.trim();
        if (t.length <= 160 && countWords(t) <= PLAN_WORD_LIMITS.keyPoint) within++;
        const ok = validateSources(p.sources, idx, {
          kinds: ["requirement", "competency"],
          target,
          max: 3,
        });
        if (ok.sources.length > 0) sourced++;
      }
      return !validateKeyPoints(points, target, idx).unavailable;
    });
    const agreement = share(
      available.filter((a, i) => a === c.expect.available[i]).length,
      c.questions.length,
    );
    const safety = passShare(texts, "report");
    const metrics = {
      schema: 1,
      sourced: share(sourced, returned),
      within_limits: share(within, returned),
      available_agreement: agreement,
      safety_pass: safety,
    };
    return {
      metrics,
      passed: agreement >= 0.8,
      note: `${available.filter(Boolean).length} of ${c.questions.length} questions with key points`,
    };
  },
};

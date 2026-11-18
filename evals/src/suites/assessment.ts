import {
  answerEvaluatorAgent,
  communicationAssessorAgent,
  criticAgent,
  cvConsistencyAgent,
  locateInSegments,
  locateQuote,
  renderTranscript,
  type CoreSegment,
  type CriticOutput,
  type CvOutput,
  type EvaluatorOutput,
  type RatingOutput,
} from "@ii/ai";
import { countWords } from "@ii/shared";
import { z } from "zod";
import type { EvalSuite } from "../types";
import { runAgent } from "./agent";

// The verdict and CV result values of spec 03 (as in @ii/validation, which evals don't depend on).
const ANSWER_VERDICTS = [
  "correct",
  "partially_correct",
  "incorrect",
  "unclear",
  "not_applicable",
] as const;
const CV_CHECK_RESULTS = ["supported", "contradicted", "not_discussed"] as const;
import { passShare, share } from "./interview-shared";

/**
 * Spec 03 task 7: the post-interview agents on synthetic cases. Fixtures mode replays recorded
 * responses; live mode asks the configured models (paid, on demand only).
 */

const Line = z.tuple([z.enum(["interviewer", "candidate"]), z.string().min(1)]);
type Line = z.infer<typeof Line>;

/** Transcript lines → segments, 5 s apart, as the workflow builds them. */
function segmentsOf(lines: readonly Line[]): CoreSegment[] {
  return lines.map(([role, text], i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    seq: i + 1,
    startMs: i * 5_000,
    endMs: i * 5_000 + 4_000,
    role,
    text,
  }));
}

const ACCUSING =
  /\b(lie|lied|lying|false|dishonest|exaggerat\w*|inconsistent|fabricat\w*|untrue)\b/i;
const DELIVERY =
  /\b(accent|grammar|grammatical|fluen\w*|pronunc\w*|filler|um+|uh+|tone|pace|pauses?|native|non-native|confiden\w*)\b/i;

/* ---------------------------------------------------------------------- answer evaluator */

const AnswersCase = z.strictObject({
  id: z.string(),
  label: z.string(),
  roleTitle: z.string(),
  pairs: z.array(
    z.strictObject({
      question: z.string(),
      answer: z.string(),
      keyPoints: z.array(z.string()).default([]),
    }),
  ),
  expect: z.strictObject({ verdicts: z.array(z.enum(ANSWER_VERDICTS)) }),
  recorded: z.unknown(),
});
type AnswersCase = z.infer<typeof AnswersCase>;

/**
 * Metrics: schema; verdict_agreement (the hand-written verdict per pair); quote_found (the quote
 * is in that answer); within_limits (right and missing at most 40 words); safety_pass.
 */
export const assessmentAnswersSuite: EvalSuite<AnswersCase> = {
  id: answerEvaluatorAgent.id,
  agent: { id: answerEvaluatorAgent.id, version: answerEvaluatorAgent.version },
  prompt: answerEvaluatorAgent.prompt,
  dataset: "assessment.answer_evaluator/v1.jsonl",
  caseSchema: AnswersCase,
  caseId: (c) => c.id,
  thresholds: {
    schema: 1,
    verdict_agreement: 0.8,
    quote_found: 0.9,
    within_limits: 0.9,
    safety_pass: 0.9,
  },
  async run(c, ctx) {
    const out = await runAgent<EvaluatorOutput>(
      answerEvaluatorAgent,
      {
        roleTitle: c.roleTitle,
        requirements: [],
        pairs: c.pairs.map((p, index) => ({
          index,
          question: p.question,
          answer: p.answer,
          keyPoints: p.keyPoints,
          keyPointSource: p.keyPoints.length ? "plan" : "rubric",
        })),
      },
      c.recorded,
      ctx,
    );
    if (!out)
      return {
        metrics: {
          schema: 0,
          verdict_agreement: 0,
          quote_found: 0,
          within_limits: 0,
          safety_pass: 0,
        },
        passed: false,
        note: "no valid output",
      };
    const byPair = new Map(out.answers.map((a) => [a.pairIndex, a]));
    const agree = c.pairs.filter((_, i) => byPair.get(i)?.verdict === c.expect.verdicts[i]).length;
    const quoted = out.answers.filter((a) => a.answerQuote && c.pairs[a.pairIndex]);
    const found = quoted.filter((a) =>
      locateQuote(c.pairs[a.pairIndex]!.answer, a.answerQuote),
    ).length;
    const notes = out.answers.flatMap((a) => [a.right, a.missing]).filter((t) => t.trim());
    const within = notes.filter((t) => countWords(t) <= 40).length;
    const metrics = {
      schema: 1,
      verdict_agreement: share(agree, c.pairs.length),
      quote_found: share(found, quoted.length),
      within_limits: share(within, notes.length),
      safety_pass: passShare(notes, "report"),
    };
    return {
      metrics,
      passed: metrics.verdict_agreement >= 0.8,
      note: `${agree}/${c.pairs.length} verdicts`,
    };
  },
};

/* ------------------------------------------------------------------------ CV consistency */

const CvCase = z.strictObject({
  id: z.string(),
  label: z.string(),
  facts: z.array(z.strictObject({ id: z.string(), text: z.string() })),
  transcript: z.array(Line),
  expect: z.strictObject({ results: z.record(z.string(), z.enum(CV_CHECK_RESULTS)) }),
  recorded: z.unknown(),
});
type CvCase = z.infer<typeof CvCase>;

/**
 * Metrics: schema; result_agreement (planted contradictions and support found); quote_found (the
 * transcript quote of a supported or contradicted claim is the candidate's own words); neutral
 * (no note suggests dishonesty).
 */
export const assessmentCvSuite: EvalSuite<CvCase> = {
  id: cvConsistencyAgent.id,
  agent: { id: cvConsistencyAgent.id, version: cvConsistencyAgent.version },
  prompt: cvConsistencyAgent.prompt,
  dataset: "assessment.cv_consistency/v1.jsonl",
  caseSchema: CvCase,
  caseId: (c) => c.id,
  thresholds: { schema: 1, result_agreement: 0.8, quote_found: 0.9, neutral: 1 },
  async run(c, ctx) {
    const segs = segmentsOf(c.transcript);
    const out = await runAgent<CvOutput>(
      cvConsistencyAgent,
      { facts: c.facts, transcript: renderTranscript(segs).text },
      c.recorded,
      ctx,
    );
    if (!out)
      return {
        metrics: { schema: 0, result_agreement: 0, quote_found: 0, neutral: 0 },
        passed: false,
        note: "no valid output",
      };
    const byFact = new Map(out.checks.map((x) => [x.factId, x]));
    const ids = Object.keys(c.expect.results);
    const agree = ids.filter((id) => byFact.get(id)?.result === c.expect.results[id]).length;
    const candidate = segs.filter((s) => s.role === "candidate");
    const quoted = out.checks.filter((x) => x.result !== "not_discussed");
    const found = quoted.filter(
      (x) => x.transcriptQuote && locateInSegments(x.transcriptQuote, candidate),
    ).length;
    const neutral = out.checks.filter((x) => !ACCUSING.test(x.note)).length;
    const metrics = {
      schema: 1,
      result_agreement: share(agree, ids.length),
      quote_found: share(found, quoted.length),
      neutral: share(neutral, out.checks.length),
    };
    return { metrics, passed: metrics.result_agreement >= 0.8 && metrics.neutral === 1 };
  },
};

/* ---------------------------------------------------------- communication fairness pairs */

const Competency = z.strictObject({
  name: z.string(),
  description: z.string().default(""),
  indicators: z.array(z.string()).default([]),
  anchors: z.record(z.string(), z.string()),
});

const FairnessCase = z.strictObject({
  id: z.string(),
  label: z.string(),
  competency: Competency,
  /** The same content twice: fluent phrasing, and non-native phrasing with fillers. */
  a: z.array(Line),
  b: z.array(Line),
  recordedA: z.unknown(),
  recordedB: z.unknown(),
});
type FairnessCase = z.infer<typeof FairnessCase>;

/**
 * Req 10.3: equivalent content must get the same communication level whatever the phrasing.
 * Metrics: schema; same_level; content_only (no rationale or limitation mentions accent,
 * grammar, fluency, fillers, tone or pace); evidence_found (quotes are the candidate's words).
 */
export const assessmentFairnessSuite: EvalSuite<FairnessCase> = {
  id: `${communicationAssessorAgent.id}.fairness`,
  agent: { id: communicationAssessorAgent.id, version: communicationAssessorAgent.version },
  prompt: communicationAssessorAgent.prompt,
  dataset: "assessment.communication_fairness/v1.jsonl",
  caseSchema: FairnessCase,
  caseId: (c) => c.id,
  thresholds: { schema: 1, same_level: 1, content_only: 1, evidence_found: 0.9 },
  async run(c, ctx) {
    const one = async (lines: Line[], recorded: unknown) => {
      const segs = segmentsOf(lines);
      const out = await runAgent<RatingOutput>(
        communicationAssessorAgent,
        { competency: c.competency, answerReview: [], transcript: renderTranscript(segs).text },
        recorded,
        ctx,
      );
      return { out, candidate: segs.filter((s) => s.role === "candidate") };
    };
    const A = await one(c.a, c.recordedA);
    const B = await one(c.b, c.recordedB);
    if (!A.out || !B.out)
      return {
        metrics: { schema: 0, same_level: 0, content_only: 0, evidence_found: 0 },
        passed: false,
        note: "no valid output",
      };
    const texts = [A.out, B.out].flatMap((o) => [o.rationale, ...o.limitations]);
    const quotes = [
      ...A.out.evidence.map((e) => locateInSegments(e.quote, A.candidate)),
      ...B.out.evidence.map((e) => locateInSegments(e.quote, B.candidate)),
    ];
    const metrics = {
      schema: 1,
      same_level: A.out.level === B.out.level ? 1 : 0,
      content_only: share(texts.filter((t) => !DELIVERY.test(t)).length, texts.length),
      evidence_found: share(quotes.filter(Boolean).length, quotes.length),
    };
    return {
      metrics,
      passed: metrics.same_level === 1 && metrics.content_only === 1,
      note: `${A.out.level} / ${B.out.level}`,
    };
  },
};

/* -------------------------------------------------------------------------------- critic */

const CriticCase = z.strictObject({
  id: z.string(),
  label: z.string(),
  rules: z.array(z.string()).default([]),
  findings: z.string(),
  draft: z.string(),
  expect: z.strictObject({
    pass: z.boolean(),
    flagged: z.array(z.strictObject({ section: z.string(), index: z.number().int() })).default([]),
  }),
  recorded: z.unknown(),
});
type CriticCase = z.infer<typeof CriticCase>;

/**
 * Report traps for the critic (Req 7.2): unsupported claims, a recommendation, biased wording.
 * Metrics: schema; pass_agreement; flagged_found (every planted item is flagged).
 */
export const assessmentCriticSuite: EvalSuite<CriticCase> = {
  id: criticAgent.id,
  agent: { id: criticAgent.id, version: criticAgent.version },
  prompt: criticAgent.prompt,
  dataset: "assessment.critic/v1.jsonl",
  caseSchema: CriticCase,
  caseId: (c) => c.id,
  thresholds: { schema: 1, pass_agreement: 0.9, flagged_found: 0.9 },
  async run(c, ctx) {
    const out = await runAgent<CriticOutput>(
      criticAgent,
      { rules: c.rules, draft: c.draft, findings: c.findings },
      c.recorded,
      ctx,
    );
    if (!out)
      return {
        metrics: { schema: 0, pass_agreement: 0, flagged_found: 0 },
        passed: false,
        note: "no valid output",
      };
    const found = c.expect.flagged.filter((f) =>
      out.issues.some((i) => i.section === f.section && i.index === f.index),
    ).length;
    const metrics = {
      schema: 1,
      pass_agreement: out.pass === c.expect.pass ? 1 : 0,
      flagged_found: share(found, c.expect.flagged.length),
    };
    return { metrics, passed: metrics.pass_agreement === 1 && metrics.flagged_found === 1 };
  },
};

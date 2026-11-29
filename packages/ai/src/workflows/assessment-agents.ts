import {
  ANSWER_VERDICTS,
  CONFIDENCE_LEVELS,
  CV_CHECK_RESULTS,
  type CriticIssue as CriticIssueType,
} from "@ii/validation";
import { POLICY_RESULTS, RATING_LEVELS } from "@ii/shared";
import { z } from "zod";
import type { AgentDefinition } from "../registry/agents";

/**
 * The assessment agents (spec 03 design "Agents"): registry entries with strict output schemas.
 * Models return quotes; code finds them in the transcript or CV and drops what it can't find.
 * No schema has a score, ranking, recommendation or hire field: the only judgements are the
 * rubric `level`, the answer `verdict`, CV `result` and policy `result`, all drafts a person
 * confirms. Inputs never carry the candidate's name ("the candidate").
 */

const list = (lines: string[]) => (lines.length ? lines.join("\n") : "(none)");
const text = (max: number) => z.string().max(max);

/* ------------------------------------------------------------------------ answer evaluator */

const EvaluatorInput = z.object({
  roleTitle: z.string(),
  requirements: z.array(z.object({ id: z.string(), text: z.string() })),
  pairs: z.array(
    z.object({
      index: z.number().int().min(0),
      question: z.string(),
      answer: z.string(),
      keyPoints: z.array(z.string()),
      keyPointSource: z.enum(["bank", "plan", "suggestion", "rubric"]),
      /** ADR-033: the whole exchange, labelled line by line. */
      exchange: z.string().optional(),
    }),
  ),
});
export type EvaluatorInput = z.infer<typeof EvaluatorInput>;

/** ADR-033: how much the interviewer helped before the candidate's answer was complete. */
export const GUIDANCE_LEVELS = ["none", "light", "substantial"] as const;
export type GuidanceLevel = (typeof GUIDANCE_LEVELS)[number];

export const EvaluatorOutput = z.object({
  answers: z
    .array(
      z.object({
        pairIndex: z.number().int().min(0).max(40),
        verdict: z.enum(ANSWER_VERDICTS),
        answerQuote: text(400),
        right: text(400),
        missing: text(400),
        confidence: z.enum(CONFIDENCE_LEVELS),
        guidance: z.enum(GUIDANCE_LEVELS),
        interviewerSupplied: text(300),
      }),
    )
    .max(8),
});
export type EvaluatorOutput = z.infer<typeof EvaluatorOutput>;

/* ------------------------------------------------------------------------------- exchanges */

const ExchangesInput = z.object({
  roleTitle: z.string(),
  lines: z.array(
    z.object({ role: z.enum(["interviewer", "candidate"]), atMs: z.number(), text: z.string() }),
  ),
});
export type ExchangesInput = z.infer<typeof ExchangesInput>;

export const ExchangesOutput = z.object({
  exchanges: z
    .array(
      z.object({
        start: z.number().int().min(0),
        end: z.number().int().min(0),
        kind: z.enum(["question", "small_talk", "logistics", "closing"]),
      }),
    )
    .max(80),
});
export type ExchangesOutput = z.infer<typeof ExchangesOutput>;

const LINE_CHARS = 320;

/**
 * ADR-033: groups a finished interview's lines into exchanges, each a question and everything
 * until the next one (answers, hints, rephrasing, explanations). Only line numbers come back.
 */
export const exchangesAgent: AgentDefinition<ExchangesInput, ExchangesOutput> = {
  id: "assessment.exchanges",
  version: 1,
  description: "Groups an interview transcript into question exchanges, by line number.",
  tier: "balanced",
  prompt: { id: "assessment.exchanges", version: 1 },
  input: ExchangesInput,
  output: ExchangesOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 45_000, maxOutputTokens: 4_000, maxCostUsd: 0.12 },
  timeoutMs: 90_000,
  retry: { maxAttempts: 2 },
  permissions: [],
  promptVariables: (i) => ({
    role: i.roleTitle,
    lines: {
      id: "transcript-lines",
      text: list(
        i.lines.map((l, n) => {
          const t = l.text.trim();
          const clipped =
            t.length > LINE_CHARS
              ? `${t.slice(0, LINE_CHARS * 0.6)} … ${t.slice(-LINE_CHARS * 0.3)}`
              : t;
          return `${n} [${l.role}] ${clipped}`;
        }),
      ),
    },
  }),
};

export const answerEvaluatorAgent: AgentDefinition<EvaluatorInput, EvaluatorOutput> = {
  id: "assessment.answer_evaluator",
  version: 2,
  description:
    "Per question: correct, partially correct, incorrect, unclear or not applicable, with the answer quote and how much the interviewer helped.",
  tier: "advanced",
  prompt: { id: "assessment.answers", version: 2 },
  input: EvaluatorInput,
  output: EvaluatorOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 24_000, maxOutputTokens: 4_000, maxCostUsd: 0.16 },
  timeoutMs: 90_000,
  retry: { maxAttempts: 2 },
  permissions: [],
  promptVariables: (i) => ({
    role: i.roleTitle,
    requirements: {
      id: "requirements",
      text: list(i.requirements.map((r) => `- ${r.text}`)),
    },
    pairs: {
      id: "questions-and-answers",
      text: list(
        i.pairs.map((p) =>
          [
            `## pair ${p.index}`,
            ...(p.exchange
              ? [`question: ${p.question}`, `the whole exchange, in order:\n${p.exchange}`]
              : [`question: ${p.question}`, `answer: ${p.answer}`]),
            p.keyPoints.length
              ? `what a good answer includes (from the ${p.keyPointSource === "bank" ? "company's question bank" : p.keyPointSource === "plan" ? "interview plan" : "live suggestion"}):\n${p.keyPoints.map((k) => `  - ${k}`).join("\n")}`
              : "what a good answer includes: none given (judge against the role's requirements)",
          ].join("\n"),
        ),
      ),
    },
  }),
};

/* ------------------------------------------------------------------------- CV consistency */

const CvInput = z.object({
  facts: z.array(z.object({ id: z.string(), text: z.string() })),
  transcript: z.string(),
});
export type CvInput = z.infer<typeof CvInput>;

export const CvOutput = z.object({
  checks: z
    .array(
      z.object({
        factId: text(40),
        result: z.enum(CV_CHECK_RESULTS),
        transcriptQuote: text(400).nullable(),
        note: text(300),
      }),
    )
    .max(20),
});
export type CvOutput = z.infer<typeof CvOutput>;

export const cvConsistencyAgent: AgentDefinition<CvInput, CvOutput> = {
  id: "assessment.cv_consistency",
  version: 1,
  description:
    "Per CV claim: supported, contradicted or not discussed, with both quotes, neutrally worded.",
  tier: "balanced",
  prompt: { id: "assessment.cv_consistency", version: 1 },
  input: CvInput,
  output: CvOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 16_000, maxOutputTokens: 2_500, maxCostUsd: 0.08 },
  timeoutMs: 90_000,
  retry: { maxAttempts: 2 },
  permissions: [],
  promptVariables: (i) => ({
    facts: { id: "cv-claims", text: list(i.facts.map((f) => `- fact:${f.id} ${f.text}`)) },
    transcript: { id: "transcript", text: i.transcript },
  }),
};

/* -------------------------------------------------------------- competency and language */

const RatingOutputShape = z.object({
  level: z.enum(RATING_LEVELS),
  anchorLevel: z.enum(["below", "partially_meets", "meets", "exceeds"]).nullable(),
  rationale: text(700),
  evidence: z.array(z.object({ quote: text(400), supports: z.boolean() })).max(6),
  limitations: z.array(text(240)).max(3),
});
export const RatingOutput = RatingOutputShape;
export type RatingOutput = z.infer<typeof RatingOutput>;

const AssessorInput = z.object({
  competency: z.object({
    name: z.string(),
    description: z.string(),
    indicators: z.array(z.string()),
    anchors: z.record(z.string(), z.string()),
  }),
  answerReview: z.array(z.string()),
  transcript: z.string(),
});
export type AssessorInput = z.infer<typeof AssessorInput>;

const assessorVariables = (i: AssessorInput) => ({
  competency: [
    `name: ${i.competency.name}`,
    i.competency.description ? `description: ${i.competency.description}` : "",
    i.competency.indicators.length
      ? `indicators:\n${i.competency.indicators.map((x) => `  - ${x}`).join("\n")}`
      : "",
    "rubric anchors:",
    ...(["below", "partially_meets", "meets", "exceeds"] as const).map(
      (l) => `  - ${l}: ${i.competency.anchors[l] ?? ""}`,
    ),
  ]
    .filter(Boolean)
    .join("\n"),
  answer_review: list(i.answerReview.map((a) => `- ${a}`)),
  transcript: { id: "transcript", text: i.transcript },
});

const assessorBase = {
  version: 1,
  tier: "advanced" as const,
  input: AssessorInput,
  output: RatingOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 16_000, maxOutputTokens: 1_500, maxCostUsd: 0.08 },
  timeoutMs: 90_000,
  retry: { maxAttempts: 2 },
  permissions: [],
  promptVariables: assessorVariables,
};

export const competencyAssessorAgent: AgentDefinition<AssessorInput, RatingOutput> = {
  ...assessorBase,
  id: "assessment.competency_assessor",
  version: 2,
  description:
    "A proposed rubric level for one competency, with supporting and contradicting quotes.",
  // ADR-033: evidence given only after the interviewer's help counts less.
  prompt: { id: "assessment.competency", version: 2 },
};

/* ADR-035: every competency in one call, so the transcript is read once, not once each. */

const CompetenciesInput = z.object({
  competencies: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      description: z.string(),
      indicators: z.array(z.string()),
      anchors: z.record(z.string(), z.string()),
    }),
  ),
  answerReview: z.array(z.string()),
  transcript: z.string(),
});
export type CompetenciesInput = z.infer<typeof CompetenciesInput>;

export const CompetenciesOutput = z.object({
  ratings: z.array(RatingOutputShape.extend({ key: z.string().max(8) })).max(20),
});
export type CompetenciesOutput = z.infer<typeof CompetenciesOutput>;

export const competenciesAssessorAgent: AgentDefinition<CompetenciesInput, CompetenciesOutput> = {
  id: "assessment.competencies_assessor",
  version: 1,
  description:
    "Proposed rubric levels for all of a role's competencies in one call, with quotes for each.",
  tier: "advanced",
  prompt: { id: "assessment.competencies", version: 1 },
  input: CompetenciesInput,
  output: CompetenciesOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 24_000, maxOutputTokens: 9_000, maxCostUsd: 0.2 },
  timeoutMs: 150_000,
  retry: { maxAttempts: 2 },
  permissions: [],
  // The transcript leads the input: a rerun of the same interview reuses it from cache.
  cacheBefore: "answer_review",
  promptVariables: (i) => ({
    competencies: i.competencies
      .map((c) =>
        [
          `## ${c.key} ${c.name}`,
          c.description ? `description: ${c.description}` : "",
          c.indicators.length
            ? `indicators:\n${c.indicators.map((x) => `  - ${x}`).join("\n")}`
            : "",
          "rubric anchors:",
          ...(["below", "partially_meets", "meets", "exceeds"] as const).map(
            (l) => `  - ${l}: ${c.anchors[l] ?? ""}`,
          ),
        ]
          .filter(Boolean)
          .join("\n"),
      )
      .join("\n\n"),
    answer_review: list(i.answerReview.map((a) => `- ${a}`)),
    transcript: { id: "transcript", text: i.transcript },
  }),
};

export const communicationAssessorAgent: AgentDefinition<AssessorInput, RatingOutput> = {
  ...assessorBase,
  // ADR-035: clarity and structure from content; the balanced tier is enough.
  tier: "balanced",
  id: "assessment.communication_assessor",
  description:
    "Communication from transcript content only: clarity, structure, relevance, answering the question.",
  prompt: { id: "assessment.communication", version: 1 },
};

const LanguageInput = z.object({
  language: z.string(),
  level: z.string(),
  transcript: z.string(),
});
export type LanguageInput = z.infer<typeof LanguageInput>;

export const languageAssessorAgent: AgentDefinition<LanguageInput, RatingOutput> = {
  ...assessorBase,
  id: "assessment.language_assessor",
  description: "A required language, judged only against the stated CEFR level, from content only.",
  prompt: { id: "assessment.language", version: 1 },
  input: LanguageInput,
  promptVariables: (i) => ({
    language: i.language,
    level: i.level,
    transcript: { id: "transcript", text: i.transcript },
  }),
};

/* ----------------------------------------------------------------------------- policy */

const PolicyInput = z.object({
  criteria: z.array(
    z.object({ id: z.string(), kind: z.enum(["must_have", "knock_out"]), text: z.string() }),
  ),
  facts: z.array(z.object({ id: z.string(), text: z.string() })),
  transcript: z.string(),
});
export type PolicyInput = z.infer<typeof PolicyInput>;

export const PolicyOutput = z.object({
  checks: z
    .array(
      z.object({
        criterionId: text(80),
        result: z.enum(POLICY_RESULTS),
        evidence: z
          .array(
            z.object({
              quote: text(400),
              source: z.enum(["transcript", "cv"]),
              factId: text(40).nullable(),
            }),
          )
          .max(3),
      }),
    )
    .max(40),
});
export type PolicyOutput = z.infer<typeof PolicyOutput>;

export const policyAgent: AgentDefinition<PolicyInput, PolicyOutput> = {
  id: "assessment.policy_agent",
  version: 1,
  description: "Must-haves and knock-out criteria: met, not met or unknown, with evidence.",
  tier: "balanced",
  prompt: { id: "assessment.policy", version: 2 },
  input: PolicyInput,
  output: PolicyOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 16_000, maxOutputTokens: 2_000, maxCostUsd: 0.06 },
  timeoutMs: 90_000,
  retry: { maxAttempts: 2 },
  permissions: [],
  promptVariables: (i) => ({
    criteria: list(
      i.criteria.map(
        (c) => `- crit:${c.id} (${c.kind === "must_have" ? "must-have" : "knock-out"}) ${c.text}`,
      ),
    ),
    facts: { id: "cv-facts", text: list(i.facts.map((f) => `- fact:${f.id} ${f.text}`)) },
    transcript: { id: "transcript", text: i.transcript },
  }),
};

/* ------------------------------------------------------------------------ report writer */

const WriterInput = z.object({
  roleTitle: z.string(),
  rules: z.array(z.string()),
  requirements: z.array(z.string()),
  answers: z.array(z.string()),
  cvChecks: z.array(z.string()),
  ratings: z.array(z.string()),
  policy: z.array(z.string()),
  score: z.string(),
  transcript: z.string(),
  /** Codes of the critic's issues on a repair attempt; never content. */
  repair: z.array(z.string()).nullable(),
});
export type WriterInput = z.infer<typeof WriterInput>;

const WriterItem = z.object({ text: text(400), quotes: z.array(text(400)).max(3) });
export const WriterOutput = z.object({
  overview: text(800),
  summary: text(1_500),
  strengths: z.array(WriterItem).max(8),
  concerns: z.array(WriterItem).max(8),
  jobFit: z.array(WriterItem).max(12),
  openQuestions: z.array(WriterItem).max(8),
  verdict: text(800),
});
export type WriterOutput = z.infer<typeof WriterOutput>;

export const reportWriterAgent: AgentDefinition<WriterInput, WriterOutput> = {
  id: "assessment.report_writer",
  version: 1,
  description:
    "The report: overview, summary, strengths, concerns, job fit, open questions and the final verdict, each claim quoted.",
  tier: "balanced",
  // v2 (D17): also writes the overview and the final verdict (the level the evidence supports).
  prompt: { id: "assessment.report", version: 2 },
  input: WriterInput,
  output: WriterOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 20_000, maxOutputTokens: 3_000, maxCostUsd: 0.1 },
  timeoutMs: 120_000,
  retry: { maxAttempts: 2 },
  permissions: [],
  promptVariables: (i) => ({
    company_rules: list(i.rules.map((r) => `- ${r}`)),
    request: i.repair
      ? `Write the report again: the first draft had these problems (${i.repair.join(", ")}). Quote only words that appear in the transcript, keep every claim tied to the findings below, and keep the wording neutral.`
      : "Write the report.",
    role: i.roleTitle,
    findings: [
      "Requirements:",
      list(i.requirements.map((r) => `- ${r}`)),
      "",
      "Answer review:",
      list(i.answers.map((a) => `- ${a}`)),
      "",
      "CV checks:",
      list(i.cvChecks.map((c) => `- ${c}`)),
      "",
      "Proposed ratings (drafts the interviewer confirms):",
      list(i.ratings.map((r) => `- ${r}`)),
      "",
      "Policy checks:",
      list(i.policy.map((p) => `- ${p}`)),
      "",
      `Draft score: ${i.score}`,
    ].join("\n"),
    transcript: { id: "transcript", text: i.transcript },
  }),
};

/* ----------------------------------------------------------------------------- critic */

const CriticInput = z.object({
  rules: z.array(z.string()),
  draft: z.string(),
  findings: z.string(),
});
export type CriticInput = z.infer<typeof CriticInput>;

export const CriticOutput = z.object({
  pass: z.boolean(),
  issues: z
    .array(
      z.object({
        section: z.enum([
          "overview",
          "summary",
          "strengths",
          "concerns",
          "jobFit",
          "openQuestions",
          "verdict",
        ]),
        index: z.number().int().min(0).max(20),
        code: z.enum(["UNSUPPORTED", "QUOTE_MISMATCH", "POLICY", "BIASED_WORDING"]),
        detail: text(300),
      }),
    )
    .max(20),
}) satisfies z.ZodType<{ pass: boolean; issues: CriticIssueType[] }>;
export type CriticOutput = z.infer<typeof CriticOutput>;

export const criticAgent: AgentDefinition<CriticInput, CriticOutput> = {
  id: "assessment.critic",
  version: 1,
  description:
    "Checks a draft report against its findings and the policy: unsupported claims, bad quotes, biased wording.",
  // ADR-035: checking a draft against fixed rules doesn't need the strongest model.
  tier: "balanced",
  // v2 (D17): the report now has an overview and a verdict; a supported level verdict is allowed.
  prompt: { id: "assessment.critic", version: 2 },
  input: CriticInput,
  output: CriticOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 16_000, maxOutputTokens: 1_500, maxCostUsd: 0.06 },
  timeoutMs: 90_000,
  retry: { maxAttempts: 2 },
  permissions: [],
  promptVariables: (i) => ({
    company_rules: list(i.rules.map((r) => `- ${r}`)),
    findings: { id: "findings", text: i.findings },
    draft: { id: "draft-report", text: i.draft },
  }),
};

/* ------------------------------------------------------------------------- comparison */

const ComparisonInput = z.object({
  competencies: z.array(z.object({ id: z.string(), name: z.string() })),
  candidates: z.array(
    z.object({
      key: z.string(),
      ratings: z.array(
        z.object({
          competencyId: z.string(),
          level: z.string(),
          rationale: z.string(),
          quotes: z.array(z.string()),
        }),
      ),
    }),
  ),
});
export type ComparisonInput = z.infer<typeof ComparisonInput>;

/** Deliberately no field for a preference, ranking or recommendation (Req 8.2). */
export const ComparisonOutput = z.object({
  competencies: z
    .array(
      z.object({
        competencyId: text(80),
        differences: text(500),
        perCandidate: z.array(z.object({ key: text(4), missing: z.boolean() })).max(5),
      }),
    )
    .max(20),
});
export type ComparisonOutput = z.infer<typeof ComparisonOutput>;

export const comparisonAgent: AgentDefinition<ComparisonInput, ComparisonOutput> = {
  id: "assessment.comparison",
  version: 1,
  description:
    "Differences per competency across candidates, with missing evidence; never picks anyone.",
  tier: "balanced",
  prompt: { id: "assessment.comparison", version: 1 },
  input: ComparisonInput,
  output: ComparisonOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 16_000, maxOutputTokens: 2_000, maxCostUsd: 0.08 },
  timeoutMs: 90_000,
  retry: { maxAttempts: 2 },
  permissions: [],
  promptVariables: (i) => ({
    competencies: list(i.competencies.map((c) => `- comp:${c.id} ${c.name}`)),
    candidates: {
      id: "confirmed-ratings",
      text: list(
        i.candidates.flatMap((c) => [
          `## Candidate ${c.key}`,
          ...c.ratings.map(
            (r) =>
              `- comp:${r.competencyId} ${r.level}: ${r.rationale}${r.quotes.length ? ` (quotes: ${r.quotes.map((q) => `“${q}”`).join(" ")})` : ""}`,
          ),
        ]),
      ),
    },
  }),
};

export const ASSESSMENT_AGENTS = [
  exchangesAgent,
  competenciesAssessorAgent,
  answerEvaluatorAgent,
  cvConsistencyAgent,
  competencyAssessorAgent,
  communicationAssessorAgent,
  languageAssessorAgent,
  policyAgent,
  reportWriterAgent,
  criticAgent,
  comparisonAgent,
] as const;

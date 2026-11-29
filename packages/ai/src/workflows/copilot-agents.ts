import { z } from "zod";
import type { AgentDefinition } from "../registry/agents";

/**
 * Live copilot and practice agents (spec 06 design "Agent registry entries"). The live path calls
 * the gateway directly with these prompts (streaming suggestions, D27); the definitions register
 * the prompts, schemas and budgets so startup checks them and the evals run them.
 */

const PassThrough = z.object({}).passthrough();

const base = {
  version: 1,
  tools: [] as const,
  maxIterations: 1,
  retry: { maxAttempts: 1 },
  // Access is checked before the run starts (session.join): sessions.run + assignment, or
  // practice.run + ownership. A hiring manager may practise without sessions.run.
  permissions: [] as const,
};

/** Suggestions stream as JSON lines; this schema describes one line for the evals. */
export const SuggestLine = z.object({
  type: z.string(),
  question: z.string(),
  why: z.string(),
  targets: z.array(z.string()).default([]),
  sources: z.array(z.object({ kind: z.string(), id: z.string(), quote: z.string().optional() })),
  keyPoints: z
    .array(
      z.object({
        text: z.string(),
        sources: z.array(
          z.object({ kind: z.string(), id: z.string(), quote: z.string().optional() }),
        ),
      }),
    )
    .default([]),
  priority: z.number().int().default(2),
});
export const SuggestOutput = z.object({ lines: z.array(SuggestLine) });

export const LiveCoverageOutput = z.object({
  changes: z
    .array(
      z.object({
        targetId: z.string(),
        level: z.enum(["touched", "covered"]),
        segmentIds: z.array(z.string()).max(20),
      }),
    )
    .max(40),
});
export type LiveCoverageOutput = z.infer<typeof LiveCoverageOutput>;

export const ClaimsOutput = z.object({
  claims: z
    .array(
      z.object({
        kind: z.enum([
          "employer",
          "role_title",
          "date",
          "duration",
          "team_size",
          "technology",
          "project_scope",
        ]),
        subject: z.string().max(160),
        value: z.string().max(240),
        quote: z.string().max(400),
        segmentIds: z.array(z.string()).min(1).max(10),
      }),
    )
    .max(10),
  clashes: z
    .array(
      z.object({
        claimIndex: z.number().int().min(0),
        otherClaimId: z.string().nullable(),
        factId: z.string().nullable(),
      }),
    )
    .max(5),
});
export type ClaimsOutput = z.infer<typeof ClaimsOutput>;

export const SummaryOutput = z.object({ summary: z.string().max(1_200) });

export const TermOutput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("term"), text: z.string().min(1).max(200) }),
  z.object({ kind: z.literal("not_a_term") }),
]);
export type TermOutput = z.infer<typeof TermOutput>;

export const SpeakerOutput = z.object({ speaker: z.enum(["interviewer", "candidate", "unsure"]) });
export type SpeakerOutput = z.infer<typeof SpeakerOutput>;

export const PersonaOutput = z.object({
  name: z.string().min(3).max(60),
  seniority: z.string().min(2).max(40),
  background: z.string().min(10).max(400),
  strengths: z.array(z.string().max(80)).min(2).max(4),
  gaps: z.array(z.string().max(80)).min(1).max(3),
  cv: z.object({
    headline: z.string().max(120),
    summary: z.string().max(400),
    skills: z.array(z.string().max(40)).min(4).max(10),
    experience: z
      .array(
        z.object({
          company: z.string().max(80),
          title: z.string().max(80),
          start: z.string().max(10),
          end: z.string().max(10),
          points: z.array(z.string().max(240)).min(2).max(4),
        }),
      )
      .min(1)
      .max(3),
    // v2: the rest of a one-page CV (all fictional).
    education: z
      .array(
        z.object({
          institution: z.string().max(100),
          qualification: z.string().max(100),
          start: z.string().max(10),
          end: z.string().max(10),
        }),
      )
      .max(2),
    languages: z.array(z.object({ name: z.string().max(40), level: z.string().max(40) })).max(4),
    certificates: z.array(z.string().max(100)).max(4),
  }),
  scriptedAnswers: z.array(z.string().max(500)).min(3).max(8),
});
export type PersonaOutput = z.infer<typeof PersonaOutput>;

export const COPILOT_SUGGEST = { id: "copilot.suggest", version: 2 } as const;
export const COPILOT_COVERAGE = { id: "copilot.coverage", version: 1 } as const;
export const COPILOT_CLAIMS = { id: "copilot.claims", version: 1 } as const;
export const COPILOT_SUMMARISE = { id: "copilot.summarise", version: 1 } as const;
export const COPILOT_TERM = { id: "copilot.term_explain", version: 1 } as const;
export const COPILOT_SPEAKER = { id: "copilot.speaker", version: 1 } as const;
export const PRACTICE_CANDIDATE = { id: "practice.candidate", version: 1 } as const;
export const PRACTICE_PERSONA = { id: "practice.persona_cv", version: 2 } as const;
export const PRACTICE_VOICE = { id: "practice.voice", version: 1 } as const;
export const LIVE_CLASSIFIER_AGENT_ID = "safety.classify_live";

export const copilotSuggestAgent: AgentDefinition = {
  ...base,
  ...COPILOT_SUGGEST,
  description: "Live follow-up questions after each candidate answer, cited to their sources.",
  tier: "fast",
  prompt: { id: "copilot.suggest", version: 2 },
  input: PassThrough,
  output: SuggestOutput,
  budget: { maxInputTokens: 8_000, maxOutputTokens: 1_400, maxCostUsd: 0.02 },
  timeoutMs: 3_500,
};

export const copilotCoverageAgent: AgentDefinition = {
  ...base,
  ...COPILOT_COVERAGE,
  description: "What the last answer touched or covered, citing the candidate's segments.",
  tier: "small",
  prompt: { id: "copilot.coverage", version: 1 },
  input: PassThrough,
  output: LiveCoverageOutput,
  budget: { maxInputTokens: 6_000, maxOutputTokens: 600, maxCostUsd: 0.005 },
  timeoutMs: 2_000,
};

export const copilotClaimsAgent: AgentDefinition = {
  ...base,
  ...COPILOT_CLAIMS,
  description: "Factual claims in the last answer and clashes with earlier claims or the CV.",
  tier: "fast",
  prompt: { id: "copilot.claims", version: 1 },
  input: PassThrough,
  output: ClaimsOutput,
  budget: { maxInputTokens: 5_000, maxOutputTokens: 700, maxCostUsd: 0.01 },
  timeoutMs: 4_000,
};

export const copilotSummariseAgent: AgentDefinition = {
  ...base,
  ...COPILOT_SUMMARISE,
  description: "A running summary of the interview so far (at most 150 words).",
  tier: "small",
  prompt: { id: "copilot.summarise", version: 1 },
  input: PassThrough,
  output: SummaryOutput,
  budget: { maxInputTokens: 3_000, maxOutputTokens: 300, maxCostUsd: 0.003 },
  timeoutMs: 3_000,
};

export const copilotTermAgent: AgentDefinition = {
  ...base,
  ...COPILOT_TERM,
  description: "A one-line explanation of a technical term, from the term and the role only.",
  tier: "small",
  prompt: { id: "copilot.term_explain", version: 1 },
  input: PassThrough,
  output: TermOutput,
  budget: { maxInputTokens: 400, maxOutputTokens: 120, maxCostUsd: 0.002 },
  timeoutMs: 3_000,
};

export const copilotSpeakerAgent: AgentDefinition = {
  ...base,
  ...COPILOT_SPEAKER,
  description: "In person on one microphone: who said the newest line, interviewer or candidate.",
  tier: "small",
  prompt: { id: "copilot.speaker", version: 1 },
  input: PassThrough,
  output: SpeakerOutput,
  budget: { maxInputTokens: 1_500, maxOutputTokens: 40, maxCostUsd: 0.001 },
  timeoutMs: 2_500,
};

export const practiceCandidateAgent: AgentDefinition = {
  ...base,
  ...PRACTICE_CANDIDATE,
  description: "A fictional candidate answering like a real person in a practice interview (D31).",
  tier: "fast",
  prompt: { id: "practice.candidate", version: 1 },
  input: PassThrough,
  output: z.object({ text: z.string() }),
  budget: { maxInputTokens: 6_000, maxOutputTokens: 450, maxCostUsd: 0.01 },
  timeoutMs: 4_000,
};

export const practicePersonaAgent: AgentDefinition = {
  ...base,
  ...PRACTICE_PERSONA,
  description: "A fictional persona with a synthetic CV for one role (D17).",
  tier: "balanced",
  // v2: a full one-page CV (education, languages, certificates), shown as "View CV".
  prompt: { id: "practice.persona_cv", version: 2 },
  input: PassThrough,
  output: PersonaOutput,
  // v2 writes a full CV: more output room.
  budget: { maxInputTokens: 3_000, maxOutputTokens: 4_500, maxCostUsd: 0.06 },
  timeoutMs: 60_000,
  retry: { maxAttempts: 2 },
  promptVariables: (i) => {
    const input = i as { seniority?: string; roleText?: string; takenNames?: string[] };
    const taken = (input.takenNames ?? []).slice(0, 20);
    return {
      request:
        `Seniority: ${input.seniority ?? "mid"}.` +
        (taken.length ? ` Use a different name from these: ${taken.join(", ")}.` : ""),
      role: { id: "role", text: input.roleText ?? "" },
    };
  },
};

export const COPILOT_AGENTS = [
  copilotSuggestAgent,
  copilotCoverageAgent,
  copilotClaimsAgent,
  copilotSummariseAgent,
  copilotTermAgent,
  copilotSpeakerAgent,
  practiceCandidateAgent,
  practicePersonaAgent,
];

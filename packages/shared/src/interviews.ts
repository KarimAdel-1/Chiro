/**
 * Interviews and prep plans (spec 05). Round types are workspace rows (`interview_round_types`);
 * these are the defaults every workspace gets (D1). Screens read the workspace's rows, never this
 * list directly, so a workspace can rename or add round types.
 */
export type RoundTypeDefinition = { key: string; label: string; defaultDurationMin: number };

export const DEFAULT_ROUND_TYPES: readonly RoundTypeDefinition[] = [
  { key: "screening", label: "Screening", defaultDurationMin: 30 },
  { key: "technical", label: "Technical", defaultDurationMin: 60 },
  { key: "behavioural", label: "Behavioural", defaultDurationMin: 45 },
  { key: "final", label: "Final", defaultDurationMin: 45 },
];

/** Planned interview duration in minutes (Req 2.1). */
export const PLANNED_DURATION_MIN = 10;
export const PLANNED_DURATION_MAX = 240;

/** Plan size (D4, FR-406): default 8 questions, 3 to 20; "Generate more" adds 3 (1 to 10). */
export const PLAN_QUESTION_COUNT_DEFAULT = 8;
export const PLAN_QUESTION_COUNT_MIN = 3;
export const PLAN_QUESTION_LIMIT = 20;
export const GENERATE_MORE_DEFAULT = 3;
export const GENERATE_MORE_MAX = 10;
/** Technical share in steps of 10 %; behavioural is the rest. The default is an even split. */
export const PLAN_MIX_TECHNICAL_DEFAULT = 50;

/** Word limits for plan text (Req 6.3, 9.1, design.md "Sources and grounding" rule 7). */
export const PLAN_WORD_LIMITS = {
  question: 30,
  why: 20,
  claimReason: 20,
  keyPoint: 25,
  coverageNote: 40,
} as const;

/** Words as people count them: runs of non-space characters. */
export function countWords(text: string): number {
  const t = text.trim();
  return t === "" ? 0 : t.split(/\s+/).length;
}

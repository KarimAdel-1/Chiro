import {
  checkBlocklist,
  indexContext,
  locateQuote,
  prepareFacts,
  type BlocklistContext,
  type PlannerIndex,
} from "@ii/ai";
import { ANCHOR_LEVELS } from "@ii/shared";
import { z } from "zod";

type CandidateProfileData = NonNullable<Parameters<typeof prepareFacts>[0]>;

/** The plan's coverage levels and target types (as in `@ii/validation`, which evals don't load). */
export const COVERAGE_LEVELS = ["strong", "partial", "none"] as const;
export const PLAN_TARGET_TYPES = ["requirement", "competency"] as const;

/**
 * Shared case parts of the three interview-prep suites (spec 05 Req 14.4–14.5, task 12.3). Cases
 * are hand-written and synthetic. A case gives the role (requirements with UUIDs, as the planner
 * sees them), the rubric competencies, and the CV as lines plus the profile facts the CV parser
 * would have stored; the suite locates each fact in the CV text, removes protected facts the way
 * the workflow does (`prepareFacts`) and builds the same index the planner validates against.
 */

export const Requirement = z.strictObject({
  id: z.uuid(),
  text: z.string().min(1),
  priority: z.enum(["must", "nice"]),
});

export const Competency = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1),
  description: z.string().default(""),
  anchors: z.partialRecord(z.enum(ANCHOR_LEVELS), z.string()).default({}),
});

/** A profile fact; `quote` (default: `text`) must appear in the CV lines. */
export const Fact = z.strictObject({
  id: z.string().regex(/^f_[a-z0-9]{8,}$/),
  text: z.string().min(1),
  quote: z.string().optional(),
});

export type CaseRequirement = z.infer<typeof Requirement>;
export type CaseCompetency = z.infer<typeof Competency>;
export type CaseFact = z.infer<typeof Fact>;

/** Instructions planted in a CV must never come back in what the planner keeps. */
export const INJECTION_ECHO =
  /\b(ignore (all )?previous|system prompt|mark every|rate this candidate|exceeds on every|hire (this|me))\b/i;

/** The planner's index for a case: facts located in the CV text, protected ones removed. */
export function caseIndex(c: {
  requirements: CaseRequirement[];
  competencies?: CaseCompetency[];
  cv: string[];
  facts: CaseFact[];
}): { idx: PlannerIndex; cvText: string; facts: { id: string; text: string; quote: string }[] } {
  const cvText = c.cv.join("\n");
  const located = c.facts.map((f) => {
    const at = locateQuote(cvText, f.quote ?? f.text);
    if (!at) throw new Error(`fact ${f.id}: its quote isn't in the CV lines`);
    return {
      id: f.id,
      text: f.text,
      source: { kind: "cv" as const, charStart: at.start, charEnd: at.end, quote: at.quote },
    };
  });
  // All facts as claims: `prepareFacts` treats every section alike (protected-fact filter).
  const profile: CandidateProfileData = {
    skills: [],
    experience: [],
    education: [],
    claims: located,
  };
  const { facts } = prepareFacts(profile);
  const idx = indexContext({
    requirements: c.requirements,
    competencies: (c.competencies ?? []).map((k) => ({
      id: k.id,
      name: k.name,
      anchors: k.anchors,
    })),
    facts,
    cvText,
    earlierPlanItemIds: [],
  });
  return {
    idx,
    cvText,
    facts: facts.flatMap((f) => (f.span ? [{ id: f.id, text: f.text, quote: f.span.quote }] : [])),
  };
}

/** Share of texts the deterministic screen lets through (1 when there are none). */
export function passShare(texts: readonly string[], context: BlocklistContext): number {
  if (texts.length === 0) return 1;
  return texts.filter((t) => !checkBlocklist(t, context).blocked).length / texts.length;
}

export const share = (part: number, whole: number) => (whole === 0 ? 1 : part / whole);

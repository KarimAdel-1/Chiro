import { countWords, PLAN_WORD_LIMITS, type RequirementPriority } from "@ii/shared";
import type {
  CoverageEntry,
  KeyPoint,
  PlanQuestionKind,
  PlanTargetType,
  ProfileFact,
  SourceRef,
} from "@ii/validation";
import { checkBlocklist, normalise } from "../safety/blocklist";

/**
 * Template questions (spec 05 Req 8.5, design "Templates" [S5]): the fallback when AI is off or
 * failed, or the classifier is down. Built by code with fixed wording from stored text only, so
 * they carry no model text. One per uncovered must-have requirement and one per stored profile
 * claim with a CV span; every one passes `checkBlocklist(text, "report")`, the context used for
 * CV statements. Shapes match `NewPlanItem` and `MergeIncomingItem`, so callers can merge them
 * with `mergePlanItems` and store them as they are.
 */

export type TemplateRequirement = { id: string; text: string; priority: RequirementPriority };
export type TemplateCompetency = { id: string; name: string };

export type TemplateQuestion = {
  origin: "template";
  kind: PlanQuestionKind;
  question: string;
  why: string;
  keyPoints: KeyPoint[];
  targetType: PlanTargetType;
  targetId: string;
  sources: SourceRef[];
  priority: 1 | 2 | 3;
  mustHave: boolean;
  normalisedText: string;
};

export type TemplateInput = {
  requirements: readonly TemplateRequirement[];
  /** The plan's stored coverage; empty means "no analysis", so every must-have is uncovered. */
  coverage: readonly CoverageEntry[];
  /** `CandidateProfileData.claims` of the profile the plan read (empty when there is none). */
  claims: readonly ProfileFact[];
  /** Fallback target for a claim when the role has no requirement (rubric competencies). */
  competencies?: readonly TemplateCompetency[];
};

export type TemplateResult = { questions: TemplateQuestion[]; blocked: number };

const QUOTE_MAX = 400;

const REQUIREMENT_FRAME = {
  before: "This role needs",
  after: "Can you walk me through a specific time you did this?",
  why: "Must-have requirement without evidence in the CV.",
  whyNotAnalysed: "Must-have requirement; the CV hasn't been compared with it yet.",
};
const CLAIM_FRAME = {
  before: "Your CV says",
  after: "What exactly was your part, and what was the result?",
  why: "A CV claim worth checking with specifics.",
};

/** Cut stored text so that the whole question stays within the 30-word limit. */
function fitted(frame: { before: string; after: string }, stored: string): string | null {
  const room = PLAN_WORD_LIMITS.question - countWords(frame.before) - countWords(frame.after);
  const words = stored
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.?!:;,]+$/, "")
    .split(" ");
  if (room <= 0 || words[0] === "") return null;
  const cut = words.length > room ? `${words.slice(0, room).join(" ")}…` : words.join(" ");
  return `${frame.before} “${cut}”. ${frame.after}`;
}

const tokens = (text: string) =>
  new Set(
    normalise(text)
      .split(/[^\p{L}\p{N}+#.]+/u)
      .filter((t) => t.length > 2),
  );

/**
 * The claim's target: the requirement that shares most words with it (must-haves win ties), else
 * the first must-have or requirement, else the first competency. Null when the role has neither.
 */
function claimTarget(
  fact: ProfileFact,
  requirements: readonly TemplateRequirement[],
  competencies: readonly TemplateCompetency[],
): { type: PlanTargetType; id: string; mustHave: boolean } | null {
  const words = tokens(fact.text);
  let best: TemplateRequirement | null = null;
  let bestScore = 0;
  for (const r of requirements) {
    const overlap = [...tokens(r.text)].filter((t) => words.has(t)).length;
    const better =
      overlap > bestScore ||
      (overlap === bestScore && overlap > 0 && r.priority === "must" && best?.priority !== "must");
    if (better) {
      best = r;
      bestScore = overlap;
    }
  }
  const req = best ?? requirements.find((r) => r.priority === "must") ?? requirements[0] ?? null;
  if (req) return { type: "requirement", id: req.id, mustHave: req.priority === "must" };
  const comp = competencies[0];
  return comp ? { type: "competency", id: comp.id, mustHave: false } : null;
}

export function buildTemplateQuestions(input: TemplateInput): TemplateResult {
  const questions: TemplateQuestion[] = [];
  let blocked = 0;
  const push = (q: Omit<TemplateQuestion, "normalisedText">) => {
    if (checkBlocklist(q.question, "report").blocked) {
      blocked++;
      return;
    }
    questions.push({ ...q, normalisedText: normalise(q.question) });
  };

  // An uncovered must-have: no coverage at all yet, or no entry above `none` for it.
  const covered = new Set(
    input.coverage.filter((c) => c.level !== "none").map((c) => c.requirementId),
  );
  for (const r of input.requirements) {
    if (r.priority !== "must" || covered.has(r.id)) continue;
    const question = fitted(REQUIREMENT_FRAME, r.text);
    if (!question) continue;
    push({
      origin: "template",
      kind: "technical",
      question,
      // Without any coverage the CV hasn't been compared yet: don't claim it lacks evidence.
      why: input.coverage.length === 0 ? REQUIREMENT_FRAME.whyNotAnalysed : REQUIREMENT_FRAME.why,
      keyPoints: [],
      targetType: "requirement",
      targetId: r.id,
      sources: [{ kind: "requirement", requirementId: r.id }],
      priority: 1,
      mustHave: true,
    });
  }

  for (const fact of input.claims) {
    if (fact.source.kind !== "cv") continue; // only claims with a CV span
    const question = fitted(CLAIM_FRAME, fact.text);
    const target = claimTarget(fact, input.requirements, input.competencies ?? []);
    if (!question || !target) continue;
    const span = fact.source;
    const quote = span.quote.slice(0, QUOTE_MAX);
    push({
      origin: "template",
      kind: "behavioural",
      question,
      why: CLAIM_FRAME.why,
      keyPoints: [],
      targetType: target.type,
      targetId: target.id,
      sources: [
        {
          kind: "cv",
          factId: fact.id,
          quote,
          charStart: span.charStart,
          charEnd: Math.min(span.charEnd, span.charStart + quote.length),
        },
      ],
      priority: 2,
      mustHave: target.mustHave,
    });
  }
  return { questions, blocked };
}

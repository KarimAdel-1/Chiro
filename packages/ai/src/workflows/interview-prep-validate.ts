import {
  countWords,
  PLAN_WORD_LIMITS,
  type AnchorLevel,
  type RequirementPriority,
} from "@ii/shared";
import {
  DROP_REASONS,
  SourceRef,
  type CandidateProfileData,
  type CoverageEntry,
  type CoverageLevel,
  type DropReason,
  type KeyPoint,
  type PlanClaim,
  type PlanGap,
  type PlanQuestionKind,
  type PlanTargetType,
  type ProfileFact,
  type SourceKind,
} from "@ii/validation";
import { checkBlocklist, normalise } from "../safety/blocklist";
import type { SafetyCheckContext, SafetyFilter, SafetyVerdict } from "../safety/classifier";
import { quoteMatches } from "../safety/grounding";
import { locateQuote } from "../safety/locate";
import { sourceKey } from "./interview-prep-merge";

/**
 * Planner validation and safety (spec 05 task 8, design "Sources and grounding" and "Safety";
 * Req 4.3, 5.1–5.3, 6.1–6.4, 8.1, 8.4, 9.1–9.3). Code only, no model: the prep workflows
 * (task 10) run model output through these functions before anything is stored.
 *
 * - Every source is checked against what node 1 loaded for this workspace, role, rubric version
 *   and profile. Unknown IDs and CV quotes that aren't in the stored text are dropped; code sets
 *   the CV span and the quote (never the model). An item left without a valid source is dropped.
 * - Claims are built by code from the selected fact; the model only picks a fact and a reason.
 * - Length limits, duplicates, targets, must-haves first and the technical/behavioural split.
 * - Safety: protected profile facts are removed before any agent sees them; every model-written
 *   text passes the blocklist and the classifier, and a classifier outage drops all of it.
 *
 * Drop counts: `UNKNOWN_ID` and `QUOTE_NOT_FOUND` count sources dropped from an item; the other
 * codes (and `UNKNOWN_ID` for an unknown target or requirement) count items dropped. Counts only:
 * no content is returned with them, and nothing here logs.
 */

/* ----------------------------------------------------------------------------- context */

export type PlannerRequirement = { id: string; text: string; priority: RequirementPriority };
export type PlannerCompetency = {
  id: string;
  name: string;
  anchors: Partial<Record<AnchorLevel, string>>;
};

/** A profile fact as the planner sees it. Only facts with a CV span can be cited or claimed. */
export type PlannerFact = {
  id: string;
  text: string;
  span: { charStart: number; charEnd: number; quote: string } | null;
};

export type PlannerContext = {
  requirements: readonly PlannerRequirement[];
  competencies: readonly PlannerCompetency[];
  /** Facts after `prepareFacts` (protected ones already removed). */
  facts: readonly PlannerFact[];
  /** The extracted CV text the profile's spans point into; null when there is none. */
  cvText: string | null;
  /** IDs of plan items of the earlier, non-cancelled plan of the same application. */
  earlierPlanItemIds: Iterable<string>;
};

export type Dropped = Record<DropReason, number>;

export function emptyDropped(): Dropped {
  return Object.fromEntries(DROP_REASONS.map((r) => [r, 0])) as Dropped;
}

export function addDropped(...all: Dropped[]): Dropped {
  const out = emptyDropped();
  for (const d of all) for (const r of DROP_REASONS) out[r] += d[r];
  return out;
}

const QUOTE_MAX = 400;
const COVERAGE_SOURCES_MAX = 5;
const KEY_POINT_SOURCES_MAX = 3;
const KEY_POINTS_MIN = 3;
const KEY_POINTS_MAX = 4;
const KEY_POINT_CHARS_MAX = 160;
const QUESTION_CHARS_MAX = 400;
const WHY_CHARS_MAX = 300;

/** The note of a `none` coverage entry (Req 5.2): the model's note is never kept for it. */
export const INSUFFICIENT_EVIDENCE_NOTE = "Insufficient evidence in the CV";

/* ------------------------------------------------------------------------ profile facts */

function allFacts(p: CandidateProfileData): ProfileFact[] {
  return [
    ...(p.headline ? [p.headline] : []),
    ...(p.summary ? [p.summary] : []),
    ...p.skills,
    ...p.experience.flatMap((e) => [e.company, e.title, ...e.points]),
    ...p.education.flatMap((e) => [e.institution, ...(e.qualification ? [e.qualification] : [])]),
    ...p.claims,
  ];
}

/**
 * The profile's facts for the planner (Req 6.4): any fact whose text or CV quote the blocklist
 * flags in `report` context is removed here, before any agent sees it, so it can never become a
 * claim to verify. Returns how many were removed (a count, never the text).
 */
export function prepareFacts(profile: CandidateProfileData | null): {
  facts: PlannerFact[];
  removed: number;
} {
  if (!profile) return { facts: [], removed: 0 };
  const seen = new Set<string>();
  const facts: PlannerFact[] = [];
  let removed = 0;
  for (const f of allFacts(profile)) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    const span = f.source.kind === "cv" ? f.source : null;
    if (
      checkBlocklist(f.text, "report").blocked ||
      (span && checkBlocklist(span.quote, "report").blocked)
    ) {
      removed++;
      continue;
    }
    facts.push({
      id: f.id,
      text: f.text,
      span: span ? { charStart: span.charStart, charEnd: span.charEnd, quote: span.quote } : null,
    });
  }
  return { facts, removed };
}

/* ------------------------------------------------------------------------------ sources */

type Index = {
  requirements: Map<string, PlannerRequirement>;
  competencies: Map<string, PlannerCompetency>;
  facts: Map<string, PlannerFact>;
  cvText: string | null;
  earlier: Set<string>;
};

/** Build the lookups once per run; every validator takes the result. */
export function indexContext(ctx: PlannerContext): Index {
  return {
    requirements: new Map(ctx.requirements.map((r) => [r.id, r])),
    competencies: new Map(ctx.competencies.map((c) => [c.id, c])),
    facts: new Map(ctx.facts.map((f) => [f.id, f])),
    cvText: ctx.cvText,
    earlier: new Set(ctx.earlierPlanItemIds),
  };
}
export type PlannerIndex = ReturnType<typeof indexContext>;

type Target = { type: PlanTargetType; id: string };
type SourceRule = { kinds: readonly SourceKind[]; target?: Target; max?: number };

type Checked = { ok: SourceRef } | { drop: "UNKNOWN_ID" | "QUOTE_NOT_FOUND" };

/** A CV source located by code: span and quote come from the stored text, cut to 400 chars. */
function locatedCv(
  idx: Index,
  fact: PlannerFact & { span: NonNullable<PlannerFact["span"]> },
  quote: string,
): Checked {
  const cv = idx.cvText;
  if (!cv) return { drop: "QUOTE_NOT_FOUND" };
  // The quote must belong to the fact (its text or its CV span), and be found in the CV text.
  if (!quoteMatches(quote, fact.text) && !quoteMatches(quote, fact.span.quote)) {
    return { drop: "QUOTE_NOT_FOUND" };
  }
  const at = locateQuote(cv, quote, fact.span.charStart) ?? locateQuote(cv, quote);
  if (!at) return { drop: "QUOTE_NOT_FOUND" };
  const text = at.quote.slice(0, QUOTE_MAX);
  return {
    ok: {
      kind: "cv",
      factId: fact.id,
      quote: text,
      charStart: at.start,
      charEnd: at.start + text.length,
    },
  };
}

function checkSource(raw: unknown, idx: Index, rule: SourceRule): Checked {
  const parsed = SourceRef.safeParse(raw);
  if (!parsed.success) return { drop: "UNKNOWN_ID" };
  const s = parsed.data;
  if (!rule.kinds.includes(s.kind)) return { drop: "UNKNOWN_ID" };
  const t = rule.target;
  switch (s.kind) {
    case "requirement":
      if (!idx.requirements.has(s.requirementId)) return { drop: "UNKNOWN_ID" };
      if (t && (t.type !== "requirement" || t.id !== s.requirementId))
        return { drop: "UNKNOWN_ID" };
      return { ok: { kind: "requirement", requirementId: s.requirementId } };
    case "competency": {
      const c = idx.competencies.get(s.competencyId);
      if (!c) return { drop: "UNKNOWN_ID" };
      if (s.anchorLevel !== undefined && !c.anchors[s.anchorLevel]?.trim()) {
        return { drop: "UNKNOWN_ID" };
      }
      if (t && (t.type !== "competency" || t.id !== s.competencyId)) return { drop: "UNKNOWN_ID" };
      return {
        ok: {
          kind: "competency",
          competencyId: s.competencyId,
          ...(s.anchorLevel ? { anchorLevel: s.anchorLevel } : {}),
        },
      };
    }
    case "plan_item":
      return idx.earlier.has(s.planItemId)
        ? { ok: { kind: "plan_item", planItemId: s.planItemId } }
        : { drop: "UNKNOWN_ID" };
    case "previous_report":
      // Accepted by the schema, dropped until reports exist (spec 03).
      return { drop: "UNKNOWN_ID" };
    case "cv": {
      const fact = idx.facts.get(s.factId);
      if (!fact?.span) return { drop: "UNKNOWN_ID" };
      return locatedCv(idx, { ...fact, span: fact.span }, s.quote);
    }
  }
}

/** Keep the valid sources (deduplicated, at most `max`); count the dropped ones by reason. */
export function validateSources(
  raws: readonly unknown[],
  idx: PlannerIndex,
  rule: SourceRule,
): { sources: SourceRef[]; dropped: Dropped } {
  const dropped = emptyDropped();
  const sources: SourceRef[] = [];
  const seen = new Set<string>();
  for (const raw of raws) {
    const c = checkSource(raw, idx, rule);
    if ("drop" in c) {
      dropped[c.drop]++;
      continue;
    }
    const key = sourceKey(c.ok);
    if (seen.has(key)) continue;
    seen.add(key);
    if (sources.length < (rule.max ?? Infinity)) sources.push(c.ok);
  }
  return { sources, dropped };
}

/* ---------------------------------------------------------------------- plan content */

export type RawCoverage = {
  requirementId: string;
  level: CoverageLevel;
  note: string;
  sources: readonly unknown[];
};

/**
 * CV coverage per requirement (D5). A `strong` or `partial` entry needs at least one valid CV
 * source (the requirement source is added by code); a `none` entry cites only its requirement
 * and reads "Insufficient evidence in the CV" (Req 5.2). One entry per requirement, in the
 * requirements' order.
 */
export function validateCoverage(
  raw: readonly RawCoverage[],
  idx: PlannerIndex,
): { coverage: CoverageEntry[]; dropped: Dropped } {
  const dropped = emptyDropped();
  const byRequirement = new Map<string, CoverageEntry>();
  for (const entry of raw) {
    if (!idx.requirements.has(entry.requirementId)) {
      dropped.UNKNOWN_ID++;
      continue;
    }
    if (byRequirement.has(entry.requirementId)) {
      dropped.DUPLICATE++;
      continue;
    }
    const requirementSource: SourceRef = {
      kind: "requirement",
      requirementId: entry.requirementId,
    };
    if (entry.level === "none") {
      byRequirement.set(entry.requirementId, {
        requirementId: entry.requirementId,
        level: "none",
        note: INSUFFICIENT_EVIDENCE_NOTE,
        sources: [requirementSource],
      });
      continue;
    }
    const note = entry.note.trim();
    if (countWords(note) > PLAN_WORD_LIMITS.coverageNote || note.length > 400) {
      dropped.TOO_LONG++;
      continue;
    }
    const checked = validateSources(entry.sources, idx, { kinds: ["cv", "requirement"] });
    Object.assign(dropped, addDropped(dropped, checked.dropped));
    const cv = checked.sources.filter((s) => s.kind === "cv");
    if (cv.length === 0) {
      dropped.NO_SOURCE++;
      continue;
    }
    byRequirement.set(entry.requirementId, {
      requirementId: entry.requirementId,
      level: entry.level,
      note,
      sources: [requirementSource, ...cv].slice(0, COVERAGE_SOURCES_MAX),
    });
  }
  const coverage = [...idx.requirements.keys()].flatMap((id) => {
    const e = byRequirement.get(id);
    return e ? [e] : [];
  });
  return { coverage, dropped };
}

/** Gaps (Req 4.3c): requirements the CV does not address (`none`, or no coverage entry). */
export function deriveGaps(coverage: readonly CoverageEntry[], idx: PlannerIndex): PlanGap[] {
  const covered = new Set(coverage.filter((c) => c.level !== "none").map((c) => c.requirementId));
  return [...idx.requirements.keys()]
    .filter((id) => !covered.has(id))
    .map((requirementId) => ({
      requirementId,
      sources: [{ kind: "requirement", requirementId }],
    }));
}

export type RawClaim = { factId: string; reason: string };

/**
 * Claims to verify (Req 4.3b, S5): the model picks a fact with a CV span and gives a reason; the
 * claim's text is the stored fact text and its source is built here from the fact's span.
 */
export function validateClaims(
  raw: readonly RawClaim[],
  idx: PlannerIndex,
): { claims: PlanClaim[]; dropped: Dropped } {
  const dropped = emptyDropped();
  const claims: PlanClaim[] = [];
  const seen = new Set<string>();
  for (const c of raw) {
    const fact = idx.facts.get(c.factId);
    if (!fact?.span) {
      dropped.UNKNOWN_ID++;
      continue;
    }
    if (seen.has(fact.id)) {
      dropped.DUPLICATE++;
      continue;
    }
    const reason = c.reason.trim();
    if (
      reason === "" ||
      countWords(reason) > PLAN_WORD_LIMITS.claimReason ||
      reason.length > WHY_CHARS_MAX
    ) {
      dropped.TOO_LONG++;
      continue;
    }
    const source = locatedCv(idx, { ...fact, span: fact.span }, fact.span.quote);
    if ("drop" in source) {
      dropped[source.drop]++;
      dropped.NO_SOURCE++;
      continue;
    }
    seen.add(fact.id);
    claims.push({ factId: fact.id, reason, sources: [source.ok as PlanClaim["sources"][0]] });
  }
  return { claims, dropped };
}

export type RawQuestion = {
  question: string;
  why: string;
  kind: PlanQuestionKind;
  targetType: PlanTargetType;
  targetId: string;
  priority?: number;
  sources: readonly unknown[];
};

export type ValidQuestion = {
  question: string;
  why: string;
  kind: PlanQuestionKind;
  targetType: PlanTargetType;
  targetId: string;
  priority: 1 | 2 | 3;
  sources: SourceRef[];
  /** The target is a must-have requirement (ordered first, Req 8.4). */
  mustHave: boolean;
  normalisedText: string;
};

const clampPriority = (p: number | undefined): 1 | 2 | 3 => (p === 1 || p === 2 || p === 3 ? p : 2);

/**
 * Questions (Req 6.3, 8.1, 8.4): at most 30 words, a why of at most 20, a target that exists in
 * this role or rubric version, at least one valid source, no repeat of a question already in the
 * plan (`existingTexts`, normalised) or earlier in this batch. Must-have targets first.
 */
export function validateQuestions(
  raw: readonly RawQuestion[],
  idx: PlannerIndex,
  opts: { existingTexts?: Iterable<string> } = {},
): { questions: ValidQuestion[]; dropped: Dropped } {
  const dropped = emptyDropped();
  const seen = new Set(opts.existingTexts ?? []);
  const kept: ValidQuestion[] = [];
  for (const q of raw) {
    const question = q.question.trim();
    const why = q.why.trim();
    if (
      question === "" ||
      countWords(question) > PLAN_WORD_LIMITS.question ||
      question.length > QUESTION_CHARS_MAX ||
      countWords(why) > PLAN_WORD_LIMITS.why ||
      why.length > WHY_CHARS_MAX
    ) {
      dropped.TOO_LONG++;
      continue;
    }
    const requirement = q.targetType === "requirement" ? idx.requirements.get(q.targetId) : null;
    const competency = q.targetType === "competency" ? idx.competencies.get(q.targetId) : null;
    if (!requirement && !competency) {
      dropped.UNKNOWN_ID++;
      continue;
    }
    const checked = validateSources(q.sources, idx, {
      kinds: ["cv", "requirement", "competency", "plan_item"],
    });
    Object.assign(dropped, addDropped(dropped, checked.dropped));
    if (checked.sources.length === 0) {
      dropped.NO_SOURCE++;
      continue;
    }
    const normalisedText = normalise(question);
    if (seen.has(normalisedText)) {
      dropped.DUPLICATE++;
      continue;
    }
    seen.add(normalisedText);
    kept.push({
      question,
      why,
      kind: q.kind,
      targetType: q.targetType,
      targetId: q.targetId,
      priority: clampPriority(q.priority),
      sources: checked.sources,
      mustHave: requirement?.priority === "must",
      normalisedText,
    });
  }
  // Stable: must-haves first, otherwise the model's order.
  const questions = kept
    .map((q, i) => ({ q, i }))
    .sort((a, b) => Number(b.q.mustHave) - Number(a.q.mustHave) || a.i - b.i)
    .map((x) => x.q);
  return { questions, dropped };
}

export type RawKeyPoint = { text: string; sources: readonly unknown[] };

/**
 * "What a good answer includes" (Req 9.1–9.2): each point at most 25 words and 160 characters,
 * with 1–3 sources limited to the question's target (the requirement, or the competency and its
 * anchor). 3–4 valid points are kept; fewer leaves none ("Key points unavailable").
 */
export function validateKeyPoints(
  raw: readonly RawKeyPoint[],
  target: Target,
  idx: PlannerIndex,
): { keyPoints: KeyPoint[]; unavailable: boolean; dropped: Dropped } {
  const dropped = emptyDropped();
  const kept: KeyPoint[] = [];
  const seen = new Set<string>();
  for (const k of raw) {
    const text = k.text.trim();
    if (
      text === "" ||
      text.length > KEY_POINT_CHARS_MAX ||
      countWords(text) > PLAN_WORD_LIMITS.keyPoint
    ) {
      dropped.TOO_LONG++;
      continue;
    }
    const checked = validateSources(k.sources, idx, {
      kinds: ["requirement", "competency"],
      target,
      max: KEY_POINT_SOURCES_MAX,
    });
    Object.assign(dropped, addDropped(dropped, checked.dropped));
    if (checked.sources.length === 0) {
      dropped.NO_SOURCE++;
      continue;
    }
    const n = normalise(text);
    if (seen.has(n)) {
      dropped.DUPLICATE++;
      continue;
    }
    seen.add(n);
    if (kept.length < KEY_POINTS_MAX) kept.push({ text, sources: checked.sources });
  }
  const unavailable = kept.length < KEY_POINTS_MIN;
  return { keyPoints: unavailable ? [] : kept, unavailable, dropped };
}

/** The split check (Req 8.1, design rule 8): technical count within one of the chosen share. */
export function isMixOff(
  kinds: readonly PlanQuestionKind[],
  questionCount: number,
  mixTechnicalPct: number,
): boolean {
  const want = Math.round((questionCount * mixTechnicalPct) / 100);
  const technical = kinds.filter((k) => k === "technical").length;
  return Math.abs(technical - want) > 1;
}

/* ---------------------------------------------------------------------- whole draft */

export type RawPlanDraft = {
  coverage?: readonly RawCoverage[];
  claims?: readonly RawClaim[];
  questions?: readonly (RawQuestion & { keyPoints?: readonly RawKeyPoint[] })[];
};

export type PlanQuestionDraft = ValidQuestion & { keyPoints: KeyPoint[] };

export type PlanDraft = {
  coverage: CoverageEntry[];
  claims: PlanClaim[];
  questions: PlanQuestionDraft[];
};

/**
 * Node 6 (`validate`) in one call: coverage, claims, questions with their key points, and the mix
 * over the new questions plus the kept live ones (`keptKinds`).
 */
export function validatePlanDraft(
  raw: RawPlanDraft,
  idx: PlannerIndex,
  opts: {
    questionCount: number;
    mixTechnicalPct: number;
    keptKinds?: readonly PlanQuestionKind[];
    existingTexts?: Iterable<string>;
  },
): { draft: PlanDraft; dropped: Dropped; mixOff: boolean; keyPointsUnavailable: number } {
  const cov = validateCoverage(raw.coverage ?? [], idx);
  const cl = validateClaims(raw.claims ?? [], idx);
  const rawQuestions = raw.questions ?? [];
  const qs = validateQuestions(rawQuestions, idx, { existingTexts: opts.existingTexts });
  const parts: Dropped[] = [cov.dropped, cl.dropped, qs.dropped];
  let keyPointsUnavailable = 0;
  // Key points belong to the raw question they came with (matched on normalised text).
  const rawByText = new Map(rawQuestions.map((q) => [normalise(q.question.trim()), q]));
  const questions = qs.questions.map((q): PlanQuestionDraft => {
    const k = validateKeyPoints(
      rawByText.get(q.normalisedText)?.keyPoints ?? [],
      { type: q.targetType, id: q.targetId },
      idx,
    );
    parts.push(k.dropped);
    if (k.unavailable) keyPointsUnavailable++;
    return { ...q, keyPoints: k.keyPoints };
  });
  const kinds = [...(opts.keptKinds ?? []), ...questions.map((q) => q.kind)];
  return {
    draft: { coverage: cov.coverage, claims: cl.claims, questions },
    dropped: addDropped(...parts),
    mixOff: isMixOff(kinds, opts.questionCount, opts.mixTechnicalPct),
    keyPointsUnavailable,
  };
}

/* -------------------------------------------------------------------------------- safety */

export type SafetyChecker = Pick<SafetyFilter, "check">;

const isFailClosed = (v: SafetyVerdict) => !v.allowed && v.by === "fail_closed";

/**
 * Node 7 (`safety`, Req 6.1–6.2): every model-written question and why (`question` context) and
 * every key point, claim reason and coverage note (`report` context, whose blocklist also holds
 * every `question` rule) through the blocklist and then the classifier. Blocked items are dropped
 * and counted. **Fail closed:** if the classifier is down for any item, every model-written
 * question, key point, claim and coverage note of the run is dropped and `classifierDown` is set,
 * so the workflow offers code-built templates only. Text is never logged or returned with counts.
 */
export async function applyPlanSafety(
  draft: PlanDraft,
  checker: SafetyChecker,
  ctx: SafetyCheckContext,
): Promise<{ draft: PlanDraft; blocked: number; classifierDown: boolean }> {
  const modelItems =
    draft.questions.length +
    draft.questions.reduce((n, q) => n + q.keyPoints.length, 0) +
    draft.claims.length +
    draft.coverage.filter((c) => c.level !== "none").length;
  const closed = {
    draft: {
      coverage: [],
      claims: [],
      questions: [],
    } satisfies PlanDraft,
    blocked: modelItems,
    classifierDown: true,
  };

  // Questions and their whys.
  const qTexts: string[] = [];
  const qOwner: number[] = [];
  draft.questions.forEach((q, i) => {
    qTexts.push(q.question);
    qOwner.push(i);
    if (q.why) {
      qTexts.push(q.why);
      qOwner.push(i);
    }
  });
  const q = await checker.check(qTexts, "question", ctx);
  if (q.verdicts.some(isFailClosed)) return closed;
  const blockedQuestions = new Set(qOwner.filter((_, k) => !q.verdicts[k]!.allowed));

  // Key points, claim reasons and coverage notes ("report" context).
  type Ref =
    | { kind: "kp"; q: number; k: number }
    | { kind: "claim"; i: number }
    | { kind: "cov"; i: number };
  const rTexts: string[] = [];
  const refs: Ref[] = [];
  draft.questions.forEach((question, qi) => {
    if (blockedQuestions.has(qi)) return;
    question.keyPoints.forEach((kp, k) => {
      rTexts.push(kp.text);
      refs.push({ kind: "kp", q: qi, k });
    });
  });
  draft.claims.forEach((c, i) => {
    rTexts.push(c.reason);
    refs.push({ kind: "claim", i });
  });
  draft.coverage.forEach((c, i) => {
    if (c.level === "none") return; // fixed wording, not model text
    rTexts.push(c.note);
    refs.push({ kind: "cov", i });
  });
  const r = await checker.check(rTexts, "report", ctx);
  if (r.verdicts.some(isFailClosed)) return closed;
  const blockedRefs = refs.filter((_, k) => !r.verdicts[k]!.allowed);
  const blockedKp = new Set(blockedRefs.flatMap((x) => (x.kind === "kp" ? [`${x.q}:${x.k}`] : [])));
  const blockedClaims = new Set(blockedRefs.flatMap((x) => (x.kind === "claim" ? [x.i] : [])));
  const blockedCov = new Set(blockedRefs.flatMap((x) => (x.kind === "cov" ? [x.i] : [])));

  const questions = draft.questions.flatMap((question, qi): PlanQuestionDraft[] => {
    if (blockedQuestions.has(qi)) return [];
    const kept = question.keyPoints.filter((_, k) => !blockedKp.has(`${qi}:${k}`));
    return [{ ...question, keyPoints: kept.length >= KEY_POINTS_MIN ? kept : [] }];
  });
  return {
    draft: {
      coverage: draft.coverage.filter((_, i) => !blockedCov.has(i)),
      claims: draft.claims.filter((_, i) => !blockedClaims.has(i)),
      questions,
    },
    blocked: blockedQuestions.size + blockedKp.size + blockedClaims.size + blockedCov.size,
    classifierDown: false,
  };
}

import type {
  CoverageItem,
  CoverageTargetType,
  KeyPoint,
  LiveKeyPoint,
  LiveSourceRef,
  SourceRef,
  Suggestion,
  SuggestionOrigin,
  SuggestionType,
} from "@ii/validation";
import { FALLBACK_REQUIREMENT_QUESTION, isInterviewLanguage } from "@ii/shared";
import { checkBlocklist } from "../safety/blocklist";
import { locateQuote } from "../safety/locate";

/**
 * The live copilot's code steps (spec 06 design "Graph", "Validation", "Fallback", "Coverage
 * rule", D16, D21). Pure functions: no I/O, so the realtime service, the evals and the tests all
 * use the same rules. The model sees short IDs (r1, c1, p1, s1; CV facts keep their `f_` IDs);
 * code maps them back and checks every one.
 */

/* ------------------------------------------------------------------------------ context pack */

export type PackRequirement = { id: string; text: string; must: boolean };
export type PackCompetency = { id: string; name: string; description?: string };
export type PackFact = { id: string; text: string };
export type PackPlanItem = {
  id: string;
  question: string;
  status: "open" | "asked" | "dismissed";
  pinned: boolean;
  keyPoints: KeyPoint[];
  sources: SourceRef[];
};
export type PackSegment = {
  id: string;
  speaker: "interviewer" | "candidate" | "other";
  startMs: number;
  endMs: number;
  text: string;
};

/** What `load_context` reads for one turn (design.md "Graph": `load_context`). */
export type ContextPack = {
  roleTitle: string;
  requirements: PackRequirement[];
  competencies: PackCompetency[];
  facts: PackFact[];
  plan: PackPlanItem[];
  /** The session's segments, oldest first (the prompt shows the recent window). */
  segments: PackSegment[];
  summary: string | null;
  coverage: CoverageItem[];
  /** Questions shown, asked or dismissed in the session (dedupe, D16). */
  shown: string[];
  /**
   * Requirements and competencies that already have a "requirement gap" suggestion the
   * interviewer hasn't dismissed: another gap question for the same target is a repeat, however
   * it's worded.
   */
  shownGapTargets?: string[];
  /** Plan items already suggested and not dismissed: never offered twice. */
  shownPlanItemIds?: string[];
  /**
   * Transcript segments a shown follow-up already asks about: another follow-up on exactly the
   * same moment is a repeat, however it's worded.
   */
  shownFollowUpSegments?: string[];
  rules: string[];
  /** The candidate segment IDs of the turn just ended. */
  turnSegmentIds: string[];
  /** ADR-029: the role's interview language (suggestions and fallbacks are written in it). */
  language?: string;
};

export type IdMap = {
  req: Map<string, string>;
  comp: Map<string, string>;
  plan: Map<string, string>;
  seg: Map<string, string>;
  facts: Set<string>;
};

/** Verbatim window of the conversation: the last N segments (design: last 4 turns). */
export const TRANSCRIPT_WINDOW = 24;

export function buildIdMap(pack: ContextPack): IdMap {
  return {
    req: new Map(pack.requirements.map((r, i) => [`r${i + 1}`, r.id])),
    comp: new Map(pack.competencies.map((c, i) => [`c${i + 1}`, c.id])),
    plan: new Map(pack.plan.map((p, i) => [`p${i + 1}`, p.id])),
    seg: new Map(pack.segments.map((s, i) => [`s${i + 1}`, s.id])),
    facts: new Set(pack.facts.map((f) => f.id)),
  };
}

const mmss = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/** The prompt sections for a pack, with short IDs. */
export function renderPack(pack: ContextPack) {
  const targets = [
    ...pack.requirements.map(
      (r, i) => `- r${i + 1} (${r.must ? "must-have" : "nice to have"}) ${r.text}`,
    ),
    ...pack.competencies.map(
      (c, i) => `- c${i + 1} ${c.name}${c.description ? `: ${c.description}` : ""}`,
    ),
  ];
  const coverageOf = (id: string) =>
    pack.coverage.find((c) => c.targetId === id)?.level ?? "not_covered";
  const coverageLines = [
    ...pack.requirements.map((r, i) => `r${i + 1}: ${coverageOf(r.id)}`),
    ...pack.competencies.map((c, i) => `c${i + 1}: ${coverageOf(c.id)}`),
  ];
  const plan = pack.plan.map(
    (p, i) => `- p${i + 1} [${p.status}${p.pinned ? ", pinned" : ""}] ${p.question}`,
  );
  const start = Math.max(0, pack.segments.length - TRANSCRIPT_WINDOW);
  const transcript = pack.segments
    .slice(start)
    .map((s, k) => `[s${start + k + 1} ${mmss(s.startMs)}] ${s.speaker}: ${s.text}`);
  return {
    targets: targets.join("\n") || "(none)",
    coverage: coverageLines.join("\n") || "(none)",
    facts: pack.facts.map((f) => `- ${f.id}: ${f.text}`).join("\n") || "(none)",
    plan: plan.join("\n") || "(no plan yet)",
    transcript: transcript.join("\n") || "(nothing said yet)",
    summary: pack.summary ?? "",
    // The prompt lists the latest 40; the duplicate check still sees all of them. A list that
    // grew all interview long made each turn's uncached input, and its latency, grow.
    shown:
      pack.shown
        .slice(-SHOWN_IN_PROMPT)
        .map((q) => `- ${q}`)
        .join("\n") || "(none)",
    rules: pack.rules.map((r) => `- ${r}`).join("\n") || "(none)",
  };
}

/* ------------------------------------------------------------------------------- the model */

type RawSource = { kind?: unknown; id?: unknown; quote?: unknown };
type RawKeyPoint = { text?: unknown; sources?: unknown };
export type RawSuggestion = {
  type?: unknown;
  question?: unknown;
  why?: unknown;
  targets?: unknown;
  sources?: unknown;
  keyPoints?: unknown;
  priority?: unknown;
};

/** Parse one streamed line. Anything that isn't a JSON object is ignored (counted by the caller). */
export function parseSuggestionLine(line: string): RawSuggestion | null {
  const t = line
    .trim()
    .replace(/^```(?:json)?|```$/g, "")
    .replace(/,$/, "")
    .trim();
  if (!t.startsWith("{") || !t.endsWith("}")) return null;
  try {
    const v = JSON.parse(t) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as RawSuggestion) : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------------ validation */

export type DropReason =
  | "SCHEMA"
  | "TOO_LONG"
  | "UNKNOWN_ID"
  | "QUOTE_NOT_FOUND"
  | "TYPE_SOURCE_MISMATCH"
  | "DUPLICATE"
  | "BLOCKED";

export const countWords = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** Map a model source to a `LiveSourceRef` with real IDs; null if any ID or quote doesn't check. */
export function resolveSource(
  raw: RawSource,
  pack: ContextPack,
  ids: IdMap,
): { ok: LiveSourceRef } | { drop: "UNKNOWN_ID" | "QUOTE_NOT_FOUND" | "SCHEMA" } {
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const quote = typeof raw.quote === "string" ? raw.quote : "";
  switch (raw.kind) {
    case "requirement": {
      const real = ids.req.get(id);
      return real ? { ok: { kind: "requirement", requirementId: real } } : { drop: "UNKNOWN_ID" };
    }
    case "competency": {
      const real = ids.comp.get(id);
      return real ? { ok: { kind: "competency", competencyId: real } } : { drop: "UNKNOWN_ID" };
    }
    case "plan_item": {
      const real = ids.plan.get(id);
      return real ? { ok: { kind: "plan_item", planItemId: real } } : { drop: "UNKNOWN_ID" };
    }
    case "cv": {
      if (!ids.facts.has(id)) return { drop: "UNKNOWN_ID" };
      const fact = pack.facts.find((f) => f.id === id)!;
      const at = locateQuote(fact.text, quote || fact.text);
      if (!at) return { drop: "QUOTE_NOT_FOUND" };
      return { ok: { kind: "cv", factId: id as never, quote: at.quote.slice(0, 400) } };
    }
    case "transcript": {
      const real = ids.seg.get(id);
      if (!real) return { drop: "UNKNOWN_ID" };
      const seg = pack.segments.find((s) => s.id === real)!;
      const at = locateQuote(seg.text, quote || seg.text);
      if (!at) return { drop: "QUOTE_NOT_FOUND" };
      return {
        ok: {
          kind: "transcript",
          segmentIds: [real],
          quote: at.quote.slice(0, 400),
          atMs: seg.startMs,
        },
      };
    }
    default:
      return { drop: "SCHEMA" };
  }
}

/** Lowercase, NFKC, marks (Arabic short vowels, accents' combining forms) removed. */
const normText = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim();

/**
 * Token set for duplicate checks (D16): words of 3+ letters in any script (ADR-029: Arabic and
 * accented words count; an ASCII-only filter emptied Arabic questions, and two empty sets looked
 * identical).
 */
export function tokenSet(text: string): Set<string> {
  return new Set(
    normText(text)
      .replace(/[^\p{L}\p{N}' ]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

export const DUPLICATE_SIMILARITY = 0.8;
/** How many earlier questions the suggestion prompt lists (the dedupe check sees all). */
export const SHOWN_IN_PROMPT = 40;

export function isDuplicate(question: string, shown: readonly string[]): boolean {
  const t = tokenSet(question);
  // No word of 3+ letters: only the same text counts as a repeat.
  if (t.size === 0) return shown.some((q) => normText(q) === normText(question));
  return shown.some((q) => jaccard(t, tokenSet(q)) >= DUPLICATE_SIMILARITY);
}

const TYPES: readonly SuggestionType[] = ["follow_up", "verify_claim", "cover_gap", "planned"];

export type ValidSuggestion = Suggestion & {
  limitedGuidance: boolean;
  planItemId: string | null;
};

/**
 * Validation in the design.md order, for one suggestion: schema and word limits, IDs exist,
 * quotes match, type fits sources, key points with sources ("Limited guidance" below 3), the
 * blocklist, and duplicates. The classifier runs after this, in the safety step.
 */
export function validateSuggestion(
  raw: RawSuggestion,
  pack: ContextPack,
  ids: IdMap,
  alsoShown: readonly string[] = [],
  alsoGapTargets: readonly string[] = [],
): { ok: ValidSuggestion } | { drop: DropReason } {
  if (typeof raw.question !== "string" || typeof raw.why !== "string") return { drop: "SCHEMA" };
  const type = TYPES.find((t) => t === raw.type);
  if (!type) return { drop: "SCHEMA" };
  const question = raw.question.trim();
  const why = raw.why.trim();
  if (!question || !why) return { drop: "SCHEMA" };
  if (
    countWords(question) > 30 ||
    countWords(why) > 20 ||
    question.length > 300 ||
    why.length > 200
  )
    return { drop: "TOO_LONG" };

  const rawSources = Array.isArray(raw.sources) ? (raw.sources as RawSource[]).slice(0, 5) : [];
  const sources: LiveSourceRef[] = [];
  for (const r of rawSources) {
    const res = resolveSource(r, pack, ids);
    if ("drop" in res) return { drop: res.drop === "SCHEMA" ? "SCHEMA" : res.drop };
    sources.push(res.ok);
  }
  if (sources.length === 0) return { drop: "SCHEMA" };

  const has = (k: LiveSourceRef["kind"]) => sources.some((s) => s.kind === k);
  if (type === "verify_claim" && !has("cv")) return { drop: "TYPE_SOURCE_MISMATCH" };
  if (type === "cover_gap" && !has("requirement") && !has("competency"))
    return { drop: "TYPE_SOURCE_MISMATCH" };
  if (type === "planned" && !has("plan_item")) return { drop: "TYPE_SOURCE_MISMATCH" };

  const targets = (Array.isArray(raw.targets) ? raw.targets : [])
    .filter((t): t is string => typeof t === "string")
    .map((t) => ids.req.get(t) ?? ids.comp.get(t))
    .filter((t): t is string => Boolean(t))
    .slice(0, 5);

  const keyPoints: LiveKeyPoint[] = [];
  for (const kp of (Array.isArray(raw.keyPoints) ? (raw.keyPoints as RawKeyPoint[]) : []).slice(
    0,
    4,
  )) {
    if (typeof kp.text !== "string" || !kp.text.trim() || countWords(kp.text) > 25) continue;
    const kps: LiveSourceRef[] = [];
    for (const r of (Array.isArray(kp.sources) ? (kp.sources as RawSource[]) : []).slice(0, 3)) {
      const res = resolveSource(r, pack, ids);
      if ("ok" in res) kps.push(res.ok);
    }
    if (kps.length) keyPoints.push({ text: kp.text.trim().slice(0, 160), sources: kps });
  }

  for (const text of [question, why, ...keyPoints.map((k) => k.text)])
    if (checkBlocklist(text, "question").blocked) return { drop: "BLOCKED" };
  if (isDuplicate(question, [...pack.shown, ...alsoShown])) return { drop: "DUPLICATE" };
  const planId = sources.find((x) => x.kind === "plan_item");
  if (planId?.kind === "plan_item" && pack.shownPlanItemIds?.includes(planId.planItemId))
    return { drop: "DUPLICATE" };
  if (type === "follow_up" || type === "consistency") {
    const asked = new Set(pack.shownFollowUpSegments ?? []);
    const own = sources.flatMap((x) => (x.kind === "transcript" ? x.segmentIds : []));
    if (own.length && own.every((id) => asked.has(id))) return { drop: "DUPLICATE" };
  }
  if (type === "cover_gap") {
    const covered = new Set([...(pack.shownGapTargets ?? []), ...alsoGapTargets]);
    const own = gapTargets({ type, targets, sources });
    if (own.length && own.every((t) => covered.has(t))) return { drop: "DUPLICATE" };
  }

  const priority = raw.priority === 1 || raw.priority === 3 ? raw.priority : 2;
  const planSource = sources.find((s) => s.kind === "plan_item");
  return {
    ok: {
      type,
      question,
      why,
      targets,
      sources,
      keyPoints,
      priority,
      limitedGuidance: keyPoints.length < 3,
      planItemId: planSource && planSource.kind === "plan_item" ? planSource.planItemId : null,
    },
  };
}

/** What a gap suggestion is about: its targets, else the requirements or competencies it cites. */
export function gapTargets(s: { type: string; targets: string[]; sources: LiveSourceRef[] }) {
  if (s.type !== "cover_gap") return [];
  if (s.targets.length) return s.targets;
  return s.sources.flatMap((x) =>
    x.kind === "requirement" ? [x.requirementId] : x.kind === "competency" ? [x.competencyId] : [],
  );
}

/* -------------------------------------------------------------------------------- fallback */

export type FallbackSuggestion = Suggestion & {
  origin: Extract<SuggestionOrigin, "fallback_plan" | "fallback_requirement">;
  planItemId: string | null;
};

/** The D10 template for a requirement with no plan question left, in the interview's language. */
export const fallbackRequirementQuestion = (requirement: string, language = "en") =>
  FALLBACK_REQUIREMENT_QUESTION[isInterviewLanguage(language) ? language : "en"].replace(
    "{r}",
    // A function, so "$&", "$$" or "$`" in the requirement's text are kept as typed.
    () => requirement.replace(/[.?!؟]+$/, ""),
  );

/**
 * `fallback_pick` (design.md "Fallback"): up to `max` plan items not asked or dismissed, pinned
 * first; with no plan left, uncovered must-have requirements with the D10 template. Never a
 * duplicate of a question already shown.
 */
export function fallbackPick(
  pack: ContextPack,
  max = 3,
  alsoShown: readonly string[] = [],
): FallbackSuggestion[] {
  const out: FallbackSuggestion[] = [];
  const shown = [...pack.shown, ...alsoShown];
  const open = pack.plan
    .filter((p) => p.status === "open")
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const offered = new Set(pack.shownPlanItemIds ?? []);
  for (const p of open) {
    if (out.length >= max) break;
    if (offered.has(p.id) || isDuplicate(p.question, shown)) continue;
    out.push({
      type: "planned",
      question: p.question,
      why: "Next question from your interview plan.",
      targets: [],
      sources: [
        { kind: "plan_item", planItemId: p.id },
        ...p.sources.slice(0, 2),
      ] as LiveSourceRef[],
      keyPoints: p.keyPoints as LiveKeyPoint[],
      priority: p.pinned ? 1 : 2,
      origin: "fallback_plan",
      planItemId: p.id,
    });
    shown.push(p.question);
  }
  if (out.length > 0) return out;
  const covered = new Set(
    pack.coverage.filter((c) => c.level !== "not_covered").map((c) => c.targetId),
  );
  for (const r of pack.requirements.filter((x) => x.must && !covered.has(x.id))) {
    if (out.length >= max) break;
    const question = fallbackRequirementQuestion(r.text, pack.language);
    if (isDuplicate(question, shown)) continue;
    out.push({
      type: "cover_gap",
      question,
      why: "A must-have requirement that hasn't come up yet.",
      targets: [r.id],
      sources: [{ kind: "requirement", requirementId: r.id }],
      keyPoints: [],
      priority: 1,
      origin: "fallback_requirement",
      planItemId: null,
    });
    shown.push(question);
  }
  if (out.length > 0) return out;
  // Last resort (D35): plan questions still open (never asked) that were shown long enough ago
  // to have scrolled out of the list (the panel shows the latest 8), so a slow turn is still
  // covered at the fallback time without a second card for a question already on screen.
  const onScreen = pack.shown.slice(-8);
  for (const p of open) {
    if (out.length >= max) break;
    if (isDuplicate(p.question, [...alsoShown, ...onScreen])) continue;
    out.push({
      type: "planned",
      question: p.question,
      why: "Still open in your interview plan.",
      targets: [],
      sources: [
        { kind: "plan_item", planItemId: p.id },
        ...p.sources.slice(0, 2),
      ] as LiveSourceRef[],
      keyPoints: p.keyPoints as LiveKeyPoint[],
      priority: p.pinned ? 1 : 2,
      origin: "fallback_plan",
      planItemId: p.id,
    });
  }
  return out;
}

/* -------------------------------------------------------------------------------- coverage */

export type CoverageChange = {
  targetType: Extract<CoverageTargetType, "requirement" | "competency">;
  targetId: string;
  level: "touched" | "covered";
  segmentIds: string[];
};

/**
 * `apply_coverage` (design.md "Coverage rule"): drop unknown targets and segments (only the
 * candidate's segments count), `covered` needs at least 2 cited candidate segments (else it
 * becomes `touched`), and a level never goes down.
 */
export function applyCoverage(
  pack: ContextPack,
  ids: IdMap,
  raw: readonly { targetId?: unknown; level?: unknown; segmentIds?: unknown }[],
): CoverageChange[] {
  const current = new Map(pack.coverage.map((c) => [c.targetId, c.level]));
  const candidateSegs = new Set(
    pack.segments.filter((s) => s.speaker === "candidate").map((s) => s.id),
  );
  const out = new Map<string, CoverageChange>();
  for (const r of raw) {
    const short = typeof r.targetId === "string" ? r.targetId : "";
    const req = ids.req.get(short);
    const comp = ids.comp.get(short);
    const targetId = req ?? comp;
    if (!targetId) continue;
    const segs = (Array.isArray(r.segmentIds) ? r.segmentIds : [])
      .map((s) => (typeof s === "string" ? ids.seg.get(s) : undefined))
      .filter((s): s is string => Boolean(s && candidateSegs.has(s)));
    if (segs.length === 0) continue;
    let level: "touched" | "covered" =
      r.level === "covered" && segs.length >= 2 ? "covered" : "touched";
    const before = current.get(targetId);
    if (before === "covered") continue;
    if (before === "touched" && level === "touched") continue;
    const prev = out.get(targetId);
    if (prev?.level === "covered") level = "covered";
    out.set(targetId, {
      targetType: req ? "requirement" : "competency",
      targetId,
      level,
      segmentIds: [...new Set([...(prev?.segmentIds ?? []), ...segs])].slice(0, 20),
    });
  }
  return [...out.values()];
}

/**
 * The coverage state shown to the interviewer: must-haves first, then the rest; a manual override
 * wins over the AI level (Req 16.4).
 */
export function coverageState(
  targets: { type: "requirement" | "competency"; id: string; must: boolean }[],
  events: readonly { targetId: string; level: "touched" | "covered" }[],
  overrides: readonly { targetId: string; state: "covered" | "not_covered" }[],
): CoverageItem[] {
  const ai = new Map<string, "touched" | "covered">();
  for (const e of events) if (ai.get(e.targetId) !== "covered") ai.set(e.targetId, e.level);
  const manual = new Map(overrides.map((o) => [o.targetId, o.state]));
  return [...targets]
    .sort((a, b) => Number(b.must) - Number(a.must))
    .map((t) => {
      const m = manual.get(t.id);
      return m
        ? { targetType: t.type, targetId: t.id, level: m, source: "manual" as const }
        : {
            targetType: t.type,
            targetId: t.id,
            level: ai.get(t.id) ?? "not_covered",
            source: "ai" as const,
          };
    });
}

/* ---------------------------------------------------------------------------- contradictions */

/** Words that must never appear in copilot output about a candidate (design.md "Contradiction wording"). */
export const FORBIDDEN_CLASH_WORDS = [
  "inconsistent",
  "lie",
  "lied",
  "false",
  "wrong",
  "honest",
  "dishonest",
];

export function containsForbiddenWord(text: string): boolean {
  const words = new Set(text.toLowerCase().match(/[a-z]+/g) ?? []);
  return FORBIDDEN_CLASH_WORDS.some((w) => words.has(w));
}

const clip = (q: string, n = 18) => {
  const words = q.trim().split(/\s+/);
  return words.length > n ? `${words.slice(0, n).join(" ")}…` : q.trim();
};

/** D21: the neutral clarification question, from a fixed template, never from the model. */
export function clashQuestion(
  a: { quote: string; atMs: number },
  b: { quote: string; atMs: number } | { fact: string },
): string {
  if ("fact" in b)
    return `To clarify: your CV says "${clip(b.fact)}"; you mentioned "${clip(a.quote)}" (${mmss(a.atMs)}). Could you walk me through it?`;
  return `To clarify: earlier you mentioned "${clip(b.quote)}" (${mmss(b.atMs)}); now "${clip(a.quote)}" (${mmss(a.atMs)}). Could you walk me through it?`;
}

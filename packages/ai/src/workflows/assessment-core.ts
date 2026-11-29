import { createHash } from "node:crypto";
import type { EffectivePolicy, Evidence } from "@ii/validation";
import { checkBlocklist, normalise } from "../safety/blocklist";
import { locateQuote } from "../safety/locate";

/**
 * Pure code of the post-interview analysis (spec 03 task 4.1, design.md "Workflow"): who said
 * what, question–answer pairs (D2), where key points come from (D3), finding quotes (Req 13.1),
 * the rating targets including required languages (D10) and the fixed neutral wording of
 * "Points to clarify" (FR-612). No model, no database.
 */

export type SpeakerRole = "interviewer" | "candidate" | "other";

export type CoreSegment = {
  id: string;
  seq: number;
  startMs: number;
  endMs: number;
  role: SpeakerRole;
  text: string;
};

/** Same rule as the live copilot (apps/realtime `speakerRole`), so both read a session alike. */
export function roleOf(
  seg: { channel: string; speaker: string },
  map: ReadonlyMap<string, SpeakerRole> = new Map(),
): SpeakerRole {
  const assigned = map.get(seg.speaker);
  if (assigned) return assigned;
  if (seg.speaker === "candidate") return "candidate";
  if (seg.speaker === "other") return "other";
  if (seg.channel === "synthetic" || seg.channel === "system") return "candidate";
  if (seg.channel === "mic")
    return seg.speaker === "mic" || seg.speaker === "interviewer" ? "interviewer" : "other";
  return "other";
}

export const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/* ------------------------------------------------------------------- question–answer pairs */

export type QaPair = {
  index: number;
  questionSegmentIds: string[];
  questionText: string;
  answerSegmentIds: string[];
  answerText: string;
  atMs: number;
  /**
   * ADR-033: the whole exchange, labelled line by line ([interviewer]/[candidate]), when the
   * transcript was grouped into exchanges: the hints, rephrasing and explanations the
   * interviewer gave are part of what is judged.
   */
  exchange?: string;
};

export const MAX_PAIRS = 30;
const QUESTION_CHARS = 600;
const ANSWER_CHARS = 4_000;

/**
 * D2: each run of interviewer segments followed by a run of candidate segments is one question
 * and its answer, in order, at most 30. Lines of unknown speakers are skipped; an interviewer
 * run with no answer, or candidate talk with no question before it, makes no pair. A long
 * question keeps its end (where the question is); a long answer keeps its start.
 */
export function pairQuestions(segments: readonly CoreSegment[], max = MAX_PAIRS): QaPair[] {
  type Run = { role: "interviewer" | "candidate"; segs: CoreSegment[] };
  const runs: Run[] = [];
  for (const s of [...segments].sort((a, b) => a.seq - b.seq)) {
    if (s.role === "other" || !s.text.trim()) continue;
    const last = runs.at(-1);
    if (last && last.role === s.role) last.segs.push(s);
    else runs.push({ role: s.role, segs: [s] });
  }
  const pairs: QaPair[] = [];
  for (let i = 0; i + 1 < runs.length && pairs.length < max; i++) {
    const q = runs[i]!;
    const a = runs[i + 1]!;
    if (q.role !== "interviewer" || a.role !== "candidate") continue;
    const question = q.segs.map((s) => s.text.trim()).join(" ");
    const answer = a.segs.map((s) => s.text.trim()).join(" ");
    pairs.push({
      index: pairs.length,
      questionSegmentIds: q.segs.map((s) => s.id),
      questionText: question.length > QUESTION_CHARS ? question.slice(-QUESTION_CHARS) : question,
      answerSegmentIds: a.segs.map((s) => s.id),
      answerText: answer.slice(0, ANSWER_CHARS),
      atMs: q.segs[0]!.startMs,
    });
    i++; // the answer run is used
  }
  return pairs;
}

/* -------------------------------------------------------------------------------- exchanges */

/** The lines the exchange grouping numbers: known speakers only, in order. */
export function exchangeLines(segments: readonly CoreSegment[]): CoreSegment[] {
  return [...segments]
    .sort((a, b) => a.seq - b.seq)
    .filter((s) => s.role !== "other" && s.text.trim());
}

export type ExchangeRange = {
  start: number;
  end: number;
  kind: "question" | "small_talk" | "logistics" | "closing";
};

const EXCHANGE_CHARS = 5_000;

/**
 * ADR-033: question exchanges from the line ranges the `assessment.exchanges` agent returned.
 * An exchange runs from a question to the line before the next one, so everything in between
 * (the candidate's answer, the interviewer's hints, rephrasing, explanations and the answer
 * after them) is judged together. The question is the interviewer's opening lines; the answer
 * quotes may come from any candidate line of the exchange. Returns null when the ranges are not
 * ordered, inside the transcript and apart (the caller falls back to `pairQuestions`).
 */
export function exchangePairs(
  lines: readonly CoreSegment[],
  ranges: readonly ExchangeRange[],
  max = MAX_PAIRS,
): QaPair[] | null {
  let last = -1;
  for (const r of ranges) {
    if (r.start <= last || r.end < r.start || r.end >= lines.length) return null;
    last = r.end;
  }
  const pairs: QaPair[] = [];
  for (const r of ranges) {
    if (r.kind !== "question" || pairs.length >= max) continue;
    const segs = lines.slice(r.start, r.end + 1);
    const firstAnswer = segs.findIndex((s) => s.role === "candidate");
    if (firstAnswer < 0) continue;
    let opening = segs.slice(0, firstAnswer).filter((s) => s.role === "interviewer");
    // A range can start on a candidate's line ("At the end, please"). The question is then the
    // exchange's first interviewer run, else the interviewer lines just before the range.
    if (!opening.length) {
      const first = segs.findIndex((s) => s.role === "interviewer");
      if (first >= 0) {
        const end = segs.findIndex((s, k) => k > first && s.role !== "interviewer");
        opening = segs.slice(first, end < 0 ? undefined : end);
      } else {
        const before: CoreSegment[] = [];
        for (let k = r.start - 1; k >= 0 && lines[k]!.role === "interviewer"; k--)
          before.unshift(lines[k]!);
        opening = before;
      }
    }
    const answers = segs.filter((s) => s.role === "candidate");
    const question = opening.map((s) => s.text.trim()).join(" ");
    const answer = answers.map((s) => s.text.trim()).join(" ");
    let exchange = segs.map((s) => `[${s.role}] ${s.text.trim()}`).join("\n");
    if (exchange.length > EXCHANGE_CHARS)
      exchange = `${exchange.slice(0, EXCHANGE_CHARS * 0.7)}\n…\n${exchange.slice(-EXCHANGE_CHARS * 0.3)}`;
    pairs.push({
      index: pairs.length,
      questionSegmentIds: opening.map((s) => s.id),
      questionText: question.length > QUESTION_CHARS ? question.slice(-QUESTION_CHARS) : question,
      answerSegmentIds: answers.map((s) => s.id),
      answerText: answer.slice(0, ANSWER_CHARS),
      atMs: segs[0]!.startMs,
      exchange,
    });
  }
  return pairs;
}

/* --------------------------------------------------------------------------- key points */

const tokens = (s: string) =>
  new Set(
    normalise(s)
      .split(/\s+/)
      .filter((t) => t.length > 1),
  );

/** Jaccard similarity of two texts' normalised token sets. */
export function jaccard(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const t of x) if (y.has(t)) inter++;
  return inter / (x.size + y.size - inter);
}

export const KEY_POINT_MATCH = 0.6;

export type KeyPointOption = { id: string; text: string; keyPoints: string[] };

export type KeyPointChoice = {
  source: "bank" | "plan" | "suggestion" | "rubric";
  planItemId: string | null;
  suggestionId: string | null;
  keyPoints: string[];
};

/**
 * D3: the question bank first, then the interview plan, then the live suggestion; the closest
 * match at or above 0.6 within the first tier that has one. Otherwise rubric and requirements.
 */
export function chooseKeyPoints(
  question: string,
  options: {
    bank: readonly KeyPointOption[];
    plan: readonly KeyPointOption[];
    suggestions: readonly KeyPointOption[];
  },
): KeyPointChoice {
  const best = (list: readonly KeyPointOption[]) => {
    let top: { o: KeyPointOption; j: number } | null = null;
    for (const o of list) {
      if (!o.keyPoints.length) continue;
      const j = jaccard(question, o.text);
      if (j >= KEY_POINT_MATCH && (!top || j > top.j)) top = { o, j };
    }
    return top?.o ?? null;
  };
  const bank = best(options.bank);
  if (bank)
    return { source: "bank", planItemId: null, suggestionId: null, keyPoints: bank.keyPoints };
  const plan = best(options.plan);
  if (plan)
    return { source: "plan", planItemId: plan.id, suggestionId: null, keyPoints: plan.keyPoints };
  const sug = best(options.suggestions);
  if (sug)
    return {
      source: "suggestion",
      planItemId: null,
      suggestionId: sug.id,
      keyPoints: sug.keyPoints,
    };
  return { source: "rubric", planItemId: null, suggestionId: null, keyPoints: [] };
}

/* ------------------------------------------------------------------- transcript rendering */

/**
 * The transcript as agents read it: `[s3 01:02] candidate: …`. Short IDs (`s1`, `s2`, …) because
 * models copy them reliably; code maps them back. Never names: "interviewer" and "candidate".
 */
export function renderTranscript(segments: readonly CoreSegment[]): {
  text: string;
  idOf: Map<string, string>;
} {
  const idOf = new Map<string, string>();
  const lines = [...segments]
    .sort((a, b) => a.seq - b.seq)
    .filter((s) => s.text.trim())
    .map((s, i) => {
      const short = `s${i + 1}`;
      idOf.set(short, s.id);
      return `[${short} ${mmss(s.startMs)}] ${s.role}: ${s.text.trim()}`;
    });
  return { text: lines.join("\n"), idOf };
}

/* -------------------------------------------------------------------------------- quotes */

/**
 * Find a model's quote in the given segments (Req 13.1): each segment alone, then the segments
 * joined in order (a quote may run across two pieces). Returns the exact transcript slice, the
 * segments it overlaps and the start time; null when it isn't there (the item is dropped).
 */
export function locateInSegments(
  quote: string,
  segments: readonly CoreSegment[],
): Extract<Evidence, { kind: "transcript" }> | null {
  const ordered = [...segments].sort((a, b) => a.seq - b.seq);
  for (const s of ordered) {
    const at = locateQuote(s.text, quote);
    if (at)
      return {
        kind: "transcript",
        segmentIds: [s.id],
        quote: at.quote.slice(0, 400),
        atMs: s.startMs,
      };
  }
  let joined = "";
  const spans: { seg: CoreSegment; start: number; end: number }[] = [];
  for (const s of ordered) {
    if (joined) joined += " ";
    spans.push({ seg: s, start: joined.length, end: joined.length + s.text.length });
    joined += s.text;
  }
  const at = locateQuote(joined, quote);
  if (!at) return null;
  const hit = spans.filter((p) => p.start < at.end && p.end > at.start).slice(0, 10);
  if (!hit.length) return null;
  return {
    kind: "transcript",
    segmentIds: hit.map((h) => h.seg.id),
    quote: at.quote.slice(0, 400),
    atMs: hit[0]!.seg.startMs,
  };
}

export type CoreFact = { id: string; text: string; quote: string };

/** Find a quote in one CV fact (its text or its CV quote); null when it isn't there. */
export function locateInFact(
  quote: string,
  fact: CoreFact,
): Extract<Evidence, { kind: "cv" }> | null {
  const at = locateQuote(fact.quote, quote) ?? locateQuote(fact.text, quote);
  return at ? { kind: "cv", factId: fact.id, quote: at.quote.slice(0, 400) } : null;
}

/* ------------------------------------------------------------------------ rating targets */

export type RatingTarget =
  | {
      target: "competency";
      competencyId: string;
      languageId: null;
      label: string;
      weight: number;
      description: string;
      indicators: string[];
      anchors: Record<string, string>;
      /** Assessed by the communication assessor (content criteria only, Req 4.2–4.3). */
      communication: boolean;
    }
  | {
      target: "language";
      competencyId: null;
      languageId: string;
      label: string;
      weight: number;
      language: string;
      level: string;
    };

/**
 * One rating per competency of the interview's rubric, weighted by the effective policy, plus
 * one per required language (D10, weight 1). Communication competencies are recognised by name.
 */
export function ratingTargets(
  competencies: readonly {
    id: string;
    name: string;
    description: string;
    indicators: string[];
    anchors: Record<string, string>;
    defaultWeight: number;
  }[],
  policy: Pick<EffectivePolicy, "weights" | "languages">,
): RatingTarget[] {
  return [
    ...competencies.map((c): RatingTarget => ({
      target: "competency",
      competencyId: c.id,
      languageId: null,
      label: c.name,
      weight: policy.weights[c.id] ?? c.defaultWeight,
      description: c.description,
      indicators: c.indicators,
      anchors: c.anchors,
      communication: /communicat/i.test(c.name),
    })),
    ...policy.languages.map((l): RatingTarget => ({
      target: "language",
      competencyId: null,
      languageId: l.id,
      label: `Language: ${l.language} (${l.level})`,
      weight: 1,
      language: l.language,
      level: l.level,
    })),
  ];
}

/* --------------------------------------------------------------------- points to clarify */

/** FR-612, fixed neutral wording (never the model's): a CV claim the answers don't match. */
export function clarifyCvText(c: {
  cvQuote: string;
  transcriptQuote: string;
  atMs: number | null;
}) {
  const at = c.atMs === null ? "" : ` (${mmss(c.atMs)})`;
  return `To clarify: the CV says “${c.cvQuote}”; in the interview: “${c.transcriptQuote}”${at}.`;
}

/** FR-612: two statements in the interview that differ (spec 06 live clashes). */
export function clarifyClashText(c: {
  earlierQuote: string;
  earlierMs: number;
  laterQuote: string;
  laterMs: number;
}) {
  return `To clarify: earlier “${c.earlierQuote}” (${mmss(c.earlierMs)}); later “${c.laterQuote}” (${mmss(c.laterMs)}).`;
}

/** What the report says about the transcript's own limits (FR-701). */
export function transcriptLimitations(t: {
  pendingSegments: number;
  reconnects: number;
  pausedMs: number;
}): string[] {
  const out: string[] = [];
  if (t.pendingSegments)
    out.push(`${t.pendingSegments} transcript line(s) had no speaker and weren't assessed.`);
  if (t.reconnects)
    out.push(`The connection dropped ${t.reconnects} time(s); some speech may be missing.`);
  if (t.pausedMs >= 1000)
    out.push(`The interview was paused for ${mmss(t.pausedMs)}; nothing was captured then.`);
  return out;
}

/**
 * Facts of a CV-shaped profile in reading order (a practice persona's synthetic CV): headline,
 * summary, skills, experience titles, companies and points, education, claims. Facts the
 * blocklist flags are left out before any agent sees them (as the planner does, spec 05 Req 6.4).
 */
export function profileFactList(data: unknown, max = 80): CoreFact[] {
  const out: CoreFact[] = [];
  const seen = new Set<string>();
  const add = (f: unknown) => {
    const x = f as { id?: unknown; text?: unknown } | undefined;
    if (!x || typeof x.id !== "string" || typeof x.text !== "string" || !x.text.trim()) return;
    if (seen.has(x.id) || checkBlocklist(x.text, "report").blocked) return;
    seen.add(x.id);
    out.push({ id: x.id, text: x.text, quote: x.text });
  };
  const d = (data ?? {}) as Record<string, unknown>;
  add(d.headline);
  add(d.summary);
  for (const s of (d.skills as unknown[]) ?? []) add(s);
  for (const e of (d.experience as Record<string, unknown>[]) ?? []) {
    add(e.title);
    add(e.company);
    for (const p of (e.points as unknown[]) ?? []) add(p);
  }
  for (const e of (d.education as Record<string, unknown>[]) ?? []) {
    add(e.institution);
    add(e.qualification);
  }
  for (const c of (d.claims as unknown[]) ?? []) add(c);
  return out.slice(0, max);
}

/**
 * The comparison cache key (D14): the chosen applications and when each one's confirmed score
 * last changed, so a summary is reused until a confirmed rating changes.
 */
export function comparisonHash(
  entries: readonly { applicationId: string; computedAt: string }[],
): string {
  const key = [...entries]
    .sort((a, b) => a.applicationId.localeCompare(b.applicationId))
    .map((e) => `${e.applicationId}@${e.computedAt}`)
    .join("|");
  return createHash("sha256").update(key).digest("hex");
}

/**
 * A policy check's result from the agent's answer and its located evidence (spec 03 D18): any
 * result without located evidence is `unknown`, and `met` also needs the candidate's own words in
 * the interview. A CV line alone keeps its quote but stays `unknown` ("in the CV only").
 */
export function policyResult(
  result: "met" | "not_met" | "unknown",
  evidence: readonly { kind: "transcript" | "cv" }[],
): "met" | "not_met" | "unknown" {
  if (result === "unknown" || evidence.length === 0) return "unknown";
  if (result === "met" && !evidence.some((e) => e.kind === "transcript")) return "unknown";
  return result;
}

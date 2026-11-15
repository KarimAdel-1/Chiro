import { PLAN_QUESTION_LIMIT } from "@ii/shared";
import type { PlanItemOrigin, PlanMode, SourceRef } from "@ii/validation";
import { normalise } from "../safety/blocklist";

/**
 * The merge rule for "Generate plan", "Generate more", "Regenerate plan" and template questions
 * (spec 05 design "Merge rule", D6, Req 7.3, 7.7, 8.2, 8.3). Pure code with one home: the
 * workflow's `persist` node and the web app's template route both use it, through `@ii/ai/prep`.
 *
 * It never sets `pinned`, never changes a human value and never deletes a row. Items it replaces
 * ("retire") are AI items nobody pinned or edited; the caller soft-deletes those.
 */

/** What the rule needs to know about a stored plan item. */
export type MergeExistingItem = {
  id: string;
  origin: PlanItemOrigin;
  pinned: boolean;
  /** Set when a person changed the question, why or key points. */
  editedAt: Date | string | null;
  deletedAt: Date | string | null;
  normalisedText: string;
  targetId: string;
  sources: readonly SourceRef[];
};

/** A new question (model-written or a template). `mustHave` orders it first (Req 8.4). */
export type MergeIncomingItem = {
  question: string;
  targetId: string;
  sources: readonly SourceRef[];
  mustHave?: boolean;
};

export type MergeOptions = {
  mode: PlanMode;
  /** Target number of live questions after the merge (the plan's question count). */
  questionCount: number;
  /** Hard cap on live questions (Req 8.3). */
  limit?: number;
  /**
   * Live questions allowed per (target, first source) pair. Default MAX_PER_TARGET for generated
   * questions; template questions pass 1, since they only fill targets nobody has asked about.
   */
  maxPerTarget?: number;
};

export type MergeResult<T extends MergeIncomingItem> = {
  /** IDs of existing items that stay as they are (live and deleted). */
  keep: string[];
  /** IDs of live AI items that this run replaces (`generate`, `regenerate` only). */
  retire: string[];
  /** Incoming items to append, in order (must-haves first), with their normalised text. */
  add: (T & { normalisedText: string })[];
  /**
   * Incoming items dropped as repeats: same normalised text, or a (target, first source) pair
   * that already has MAX_PER_TARGET live questions.
   */
  duplicates: number;
  /** Incoming items left out because the plan was full. */
  overLimit: number;
  /** Live questions after the merge. */
  liveCount: number;
};

/** One key per cited thing, so the same fact quoted twice still counts as the same source. */
export function sourceKey(s: SourceRef): string {
  switch (s.kind) {
    case "cv":
      return `cv:${s.factId}`;
    case "requirement":
      return `requirement:${s.requirementId}`;
    case "competency":
      return `competency:${s.competencyId}:${s.anchorLevel ?? ""}`;
    case "plan_item":
      return `plan_item:${s.planItemId}`;
    case "previous_report":
      return `previous_report:${s.reportId}`;
  }
}

/**
 * At most this many live questions share one (target, first source) pair. One per pair made the
 * default 8 questions unreachable for a role with few requirements (FR-406); identical wording is
 * still a repeat.
 */
export const MAX_PER_TARGET = 3;

function targetKey(item: { targetId: string; sources: readonly SourceRef[] }): string | null {
  const first = item.sources[0];
  return first ? `${item.targetId}|${sourceKey(first)}` : null;
}

/** Items a person owns or touched: never replaced, never changed (D6). */
function isProtected(item: MergeExistingItem): boolean {
  return item.pinned || item.editedAt !== null || item.origin !== "ai";
}

export function mergePlanItems<T extends MergeIncomingItem>(
  existing: readonly MergeExistingItem[],
  incoming: readonly T[],
  opts: MergeOptions,
): MergeResult<T> {
  const limit = Math.min(opts.limit ?? PLAN_QUESTION_LIMIT, PLAN_QUESTION_LIMIT);
  const maxPerTarget = Math.max(1, opts.maxPerTarget ?? MAX_PER_TARGET);
  const keep: string[] = [];
  const retire: string[] = [];
  // A replaceable item the new run proposes again (same normalised text) stays as it is, with its
  // ID, and the incoming copy counts as a repeat: a retried or repeated run never empties the plan
  // or changes the IDs spec 06 refers to.
  const incomingTexts = new Set(incoming.map((i) => normalise(i.question)));
  for (const item of existing) {
    const replaceable =
      opts.mode !== "more" &&
      item.deletedAt === null &&
      !isProtected(item) &&
      !incomingTexts.has(item.normalisedText);
    (replaceable ? retire : keep).push(item.id);
  }
  const kept = existing.filter((i) => !retire.includes(i.id));
  const live = kept.filter((i) => i.deletedAt === null);

  // Repeated wording is checked against every existing item, deleted ones included (Req 7.6,
  // 8.2); the per-pair cap counts only the items that stay live.
  const seenTexts = new Set(existing.map((i) => i.normalisedText));
  const perTarget = new Map<string, number>();
  for (const k of live.map(targetKey))
    if (k !== null) perTarget.set(k, (perTarget.get(k) ?? 0) + 1);

  const ordered = incoming
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        Number(Boolean(b.item.mustHave)) - Number(Boolean(a.item.mustHave)) || a.index - b.index,
    );

  const capacity = Math.max(0, Math.min(opts.questionCount, limit) - live.length);
  const add: (T & { normalisedText: string })[] = [];
  let duplicates = 0;
  let overLimit = 0;
  for (const { item } of ordered) {
    const text = normalise(item.question);
    const target = targetKey(item);
    const full = target !== null && (perTarget.get(target) ?? 0) >= maxPerTarget;
    if (text === "" || seenTexts.has(text) || full) {
      duplicates++;
      continue;
    }
    if (add.length >= capacity) {
      overLimit++;
      continue;
    }
    seenTexts.add(text);
    if (target !== null) perTarget.set(target, (perTarget.get(target) ?? 0) + 1);
    add.push({ ...item, normalisedText: text });
  }
  return { keep, retire, add, duplicates, overLimit, liveCount: live.length + add.length };
}

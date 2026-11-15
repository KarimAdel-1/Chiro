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
};

export type MergeResult<T extends MergeIncomingItem> = {
  /** IDs of existing items that stay as they are (live and deleted). */
  keep: string[];
  /** IDs of live AI items that this run replaces (`generate`, `regenerate` only). */
  retire: string[];
  /** Incoming items to append, in order (must-haves first), with their normalised text. */
  add: (T & { normalisedText: string })[];
  /** Incoming items dropped as repeats (same normalised text, or same target and first source). */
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
  const keep: string[] = [];
  const retire: string[] = [];
  for (const item of existing) {
    const replaceable = opts.mode !== "more" && item.deletedAt === null && !isProtected(item);
    (replaceable ? retire : keep).push(item.id);
  }
  const kept = existing.filter((i) => !retire.includes(i.id));
  const live = kept.filter((i) => i.deletedAt === null);

  // Repeats are checked against every existing item, deleted ones included (Req 7.6, 8.2), and
  // the (target, first source) pair against the items that stay live.
  const seenTexts = new Set(existing.map((i) => i.normalisedText));
  const seenTargets = new Set(live.map(targetKey).filter((k): k is string => k !== null));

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
    if (text === "" || seenTexts.has(text) || (target !== null && seenTargets.has(target))) {
      duplicates++;
      continue;
    }
    if (add.length >= capacity) {
      overLimit++;
      continue;
    }
    seenTexts.add(text);
    if (target !== null) seenTargets.add(target);
    add.push({ ...item, normalisedText: text });
  }
  return { keep, retire, add, duplicates, overLimit, liveCount: live.length + add.length };
}

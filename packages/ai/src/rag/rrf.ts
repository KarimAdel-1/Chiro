/**
 * Reciprocal-rank fusion (spec 02 Req 9.3, design.md "RAG" step 3): score(d) = Σ 1 / (k + rank),
 * rank starting at 1 in each list. Ties keep the order of first appearance.
 */
export function reciprocalRankFusion<T>(
  lists: readonly (readonly T[])[],
  key: (item: T) => string,
  k = 60,
): { item: T; score: number }[] {
  const scores = new Map<string, { item: T; score: number; first: number }>();
  let seen = 0;
  for (const list of lists) {
    list.forEach((item, idx) => {
      const id = key(item);
      const entry = scores.get(id) ?? { item, score: 0, first: seen++ };
      entry.score += 1 / (k + idx + 1);
      scores.set(id, entry);
    });
  }
  return [...scores.values()]
    .sort((a, b) => b.score - a.score || a.first - b.first)
    .map(({ item, score }) => ({ item, score }));
}

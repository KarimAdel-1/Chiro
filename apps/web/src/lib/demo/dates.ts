/** Server-side date helpers for the demo screens (relative to today). */

export function weekStrip(from = -2, to = 3) {
  const today = new Date();
  return Array.from({ length: to - from + 1 }, (_, i) => {
    const offset = from + i;
    const d = new Date(today);
    d.setDate(today.getDate() + offset);
    return {
      offset,
      weekday: d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 1),
      date: d.getDate(),
    };
  });
}

export function dayLabel(offset: number) {
  if (offset === 0) return "Today";
  if (offset === 1) return "Tomorrow";
  if (offset === -1) return "Yesterday";
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });
}

/**
 * Chiro's ghost guide: an original pixel ghost (12 × 13 grid) that floats gently beside empty
 * lists and lost pages, so an empty screen says what to do next with a little mischief.
 */

const GRID = [
  "....llll....",
  "..llwwwwll..",
  ".lwwwwwwwwl.",
  ".lwwwwwwwwl.",
  "lwwewwwwewwl",
  "lwwewwwwewwl",
  "lwpwwwwwwpwl",
  "lwwwwwewwwwl",
  "lwwwwwwwwwwl",
  "lwwwwwwwwwwl",
  "lwwwwwwwwwwl",
  "lwwllwwllwwl",
  ".ll..ll..ll.",
] as const;

const COLORS = { l: "#b9a6ff", w: "#ffffff", e: "#1c1226", p: "#ffb3c7" } as const;

type Run = { x: number; y: number; w: number; c: keyof typeof COLORS };

const RUNS: Run[] = (() => {
  const out: Run[] = [];
  GRID.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const c = row[x];
      if (c === "." || c === undefined) {
        x++;
        continue;
      }
      let w = 1;
      while (row[x + w] === c) w++;
      out.push({ x, y, w, c: c as Run["c"] });
      x += w;
    }
  });
  return out;
})();

export function PixelGhost({
  className,
  floating = true,
}: {
  className?: string;
  /** A slow up-and-down float. */
  floating?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 12 13"
      className={[floating ? "chiro-float" : "", className].filter(Boolean).join(" ")}
      shapeRendering="crispEdges"
      aria-hidden
    >
      {RUNS.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill={COLORS[r.c]} />
      ))}
    </svg>
  );
}

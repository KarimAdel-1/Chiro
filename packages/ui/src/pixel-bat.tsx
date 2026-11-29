import { useId } from "react";

/**
 * Chiro's mascot and mark: an original pixel bat (19 × 10 grid), drawn as SVG rectangles so it
 * stays crisp at any size and weighs a few hundred bytes. Three wing positions; `animated`
 * loops up → level → down → level as a flap (the loader). The wings fade pumpkin → violet.
 *
 * Name: Chiro, from Chiroptera (bats), which find things in the dark by listening.
 */

const FRAMES = [
  // wings up
  [
    "o.................o",
    "oo...............oo",
    "ooo.....b.b.....ooo",
    "oooo....bbb....oooo",
    "ooooo..bebeb..ooooo",
    ".oooooobbbbboooooo.",
    "...ooobbbbbbbooo...",
    ".......bbbbb.......",
    "........b.b........",
    "...................",
  ],
  // wings level
  [
    "...................",
    "...................",
    "........b.b........",
    "........bbb........",
    ".oooo..bebeb..oooo.",
    "ooooooobbbbbooooooo",
    "o.ooooobbbbbooooo.o",
    "...o.o.bbbbb.o.o...",
    "........b.b........",
    "...................",
  ],
  // wings down
  [
    "...................",
    "...................",
    "........b.b........",
    "........bbb........",
    ".......bebeb.......",
    "..ooooobbbbbooooo..",
    ".oooooobbbbboooooo.",
    "oooooo.bbbbb.oooooo",
    "ooo.....b.b.....ooo",
    "o.................o",
  ],
] as const;

/** One flap: up, level, down, level. */
const CYCLE = [0, 1, 2, 1] as const;

type Run = { x: number; y: number; w: number; c: "o" | "b" | "e" };

/** Rows → runs of one colour (fewer rectangles). */
function runs(grid: readonly string[]): Run[] {
  const out: Run[] = [];
  grid.forEach((row, y) => {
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
}
const RUNS = FRAMES.map(runs);

export const BAT_COLORS = {
  body: "#1c1226",
  bodyOnDark: "#efe7ff",
  eyes: "#ff8a1f",
  wingFrom: "#ff8a1f",
  wingMid: "#9b3bd8",
  wingTo: "#5b2bd6",
} as const;

/**
 * @param frame wing position for a still bat (0 up, 1 level, 2 down). The mark uses 0.
 * @param onDark a light body for dark backgrounds.
 */
export function PixelBat({
  className,
  animated = false,
  frame = 0,
  onDark = false,
  title,
}: {
  className?: string;
  animated?: boolean;
  frame?: 0 | 1 | 2;
  onDark?: boolean;
  /** Accessible name; without it the bat is decorative. */
  title?: string;
}) {
  const id = useId().replace(/:/g, "");
  const fill = (c: Run["c"]) =>
    c === "o"
      ? `url(#w${id})`
      : c === "e"
        ? BAT_COLORS.eyes
        : onDark
          ? BAT_COLORS.bodyOnDark
          : BAT_COLORS.body;
  const draw = (f: number) =>
    RUNS[f]!.map((r, i) => (
      <rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill={fill(r.c)} />
    ));
  return (
    <svg
      viewBox="0 0 19 10"
      className={className}
      shapeRendering="crispEdges"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <defs>
        <linearGradient id={`w${id}`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="19" y2="0">
          <stop offset="0" stopColor={BAT_COLORS.wingFrom} />
          <stop offset="0.5" stopColor={BAT_COLORS.wingMid} />
          <stop offset="1" stopColor={BAT_COLORS.wingTo} />
        </linearGradient>
      </defs>
      {animated
        ? CYCLE.map((f, i) => (
            <g
              key={i}
              className="chiro-flap"
              style={{ animationDelay: `${-0.15 * ((4 - i) % 4)}s` }}
            >
              {draw(f)}
            </g>
          ))
        : draw(frame)}
    </svg>
  );
}

/** A flapping bat with a short line, for the moments the AI is working. */
export function BatLoader({
  label,
  className,
  size = "md",
}: {
  label?: string;
  className?: string;
  size?: "sm" | "md" | "lg";
}) {
  const w = size === "sm" ? "w-8" : size === "lg" ? "w-20" : "w-12";
  return (
    <span
      role="status"
      className={["inline-flex items-center gap-2.5", className].filter(Boolean).join(" ")}
    >
      <PixelBat animated className={`${w} shrink-0`} />
      {label ? <span className="text-[13px] text-muted">{label}</span> : null}
    </span>
  );
}

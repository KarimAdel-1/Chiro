import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Spec 01 task 10.3: WCAG 2.2 AA contrast for the design tokens (packages/ui/src/theme.css,
 * shared with the desktop app since spec 06).
 * Normal text needs 4.5:1. Panels are white/70 over the canvas, so text is checked against
 * both white and the canvas (the real background lies between them).
 */

const css = readFileSync(
  fileURLToPath(new URL("../../../../packages/ui/src/theme.css", import.meta.url)),
  "utf8",
);

function token(name: string): string {
  const m = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  if (!m) throw new Error(`token --${name} not found as a #rrggbb value`);
  return m[1]!;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const TEXT = ["ink", "muted", "subtle", "accent", "accent-strong", "success", "warning", "danger"];
const BACKGROUNDS = ["canvas", "surface", "surface-raised"];

describe("colour contrast (WCAG AA, 4.5:1 for normal text)", () => {
  it("matches known reference values", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  for (const fg of TEXT) {
    for (const bg of BACKGROUNDS) {
      it(`--${fg} on --${bg}`, () => {
        expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it.each([
    ["accent-ink", "accent"],
    ["surface-raised", "ink"], // primary (ink) buttons
    ["accent", "accent-soft"],
    ["success", "success-soft"],
    ["warning", "warning-soft"],
    ["danger", "danger-soft"],
  ])("--%s on --%s", (fg, bg) => {
    expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
  });
});

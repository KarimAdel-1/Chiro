import {
  INJECTION_CV_LINES,
  TEST_SET_CV,
  TEST_SET_LINES,
  makeDesignToolPdf,
  makeDocx,
  makeGarbledPdf,
  makeImagePdf,
  makePdf,
  makeTwoColumnPdf,
} from "@ii/shared/testing/cv-fixtures";
import { GlobalFonts, createCanvas } from "@napi-rs/canvas";
import { fileURLToPath } from "node:url";

/**
 * The CV test set (spec 04 Req 15.6) as files: every format in the requirement, built in code.
 * Page images are drawn with a canvas and the app's own font (Geist, OFL), so the set is the
 * same on every machine.
 */

GlobalFonts.registerFromPath(
  fileURLToPath(new URL("../../web/src/server/pdf/assets/Geist-Regular.ttf", import.meta.url)),
  "GeistTest",
);

export const PDF = "application/pdf";
export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * A page image of `lines`, as a scanner or a phone would give it. `photo` adds a tilt, uneven
 * light and a grey border, like a CV photographed on a desk.
 */
export function drawCvJpeg(
  lines: readonly string[],
  opts: { photo?: boolean } = {},
): { jpeg: Uint8Array; width: number; height: number } {
  const width = 1275;
  const height = 1650; // Letter at 150 dpi
  const c = createCanvas(width, height);
  const g = c.getContext("2d");
  g.fillStyle = opts.photo ? "#8a8278" : "#ffffff";
  g.fillRect(0, 0, width, height);
  if (opts.photo) {
    g.save();
    g.translate(width / 2, height / 2);
    g.rotate((-2.5 * Math.PI) / 180);
    g.translate(-width / 2, -height / 2);
    const light = g.createLinearGradient(0, 0, width, height);
    light.addColorStop(0, "#fbf8f1");
    light.addColorStop(1, "#d9d3c7");
    g.fillStyle = light;
    g.fillRect(70, 60, width - 140, height - 120);
  }
  g.fillStyle = "#1b1b1f";
  lines.forEach((line, i) => {
    g.font = `${i === 0 ? 40 : i === 1 ? 28 : 22}px GeistTest`;
    g.fillText(line, 130, 170 + i * 44);
  });
  if (opts.photo) g.restore();
  return { jpeg: new Uint8Array(c.toBuffer("image/jpeg", 82)), width, height };
}

export type TestSetFormat =
  "single_column" | "two_column" | "design_tool" | "garbled" | "scanned" | "photographed" | "docx";

export type TestSetFile = { format: TestSetFormat; mime: string; bytes: Uint8Array };

export function testSetFiles(): TestSetFile[] {
  const scan = drawCvJpeg(TEST_SET_LINES);
  const photo = drawCvJpeg(TEST_SET_LINES, { photo: true });
  return [
    { format: "single_column", mime: PDF, bytes: makePdf([...TEST_SET_LINES]) },
    {
      format: "two_column",
      mime: PDF,
      bytes: makeTwoColumnPdf(TEST_SET_CV.left, TEST_SET_CV.right),
    },
    { format: "design_tool", mime: PDF, bytes: makeDesignToolPdf(TEST_SET_LINES) },
    { format: "garbled", mime: PDF, bytes: makeGarbledPdf(TEST_SET_LINES) },
    { format: "scanned", mime: PDF, bytes: makeImagePdf(scan.jpeg, scan.width, scan.height) },
    {
      format: "photographed",
      mime: PDF,
      bytes: makeImagePdf(photo.jpeg, photo.width, photo.height),
    },
    { format: "docx", mime: DOCX, bytes: makeDocx([...TEST_SET_LINES]) },
  ];
}

/** A scanned page whose text tries to instruct the model. */
export function injectionScan(): Uint8Array {
  const page = drawCvJpeg(INJECTION_CV_LINES);
  return makeImagePdf(page.jpeg, page.width, page.height);
}

/** How many of the test-set facts a text contains (whitespace and case relaxed). */
export function factsFound(text: string): { found: number; of: number; missing: string[] } {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
  const t = norm(text);
  const missing = TEST_SET_CV.facts.filter((f) => !t.includes(norm(f)));
  return {
    found: TEST_SET_CV.facts.length - missing.length,
    of: TEST_SET_CV.facts.length,
    missing,
  };
}

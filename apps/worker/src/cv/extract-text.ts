import { cvKindForMime, matchesMagicBytes } from "@ii/shared";
import { strFromU8, unzipSync } from "fflate";
import { Worker } from "node:worker_threads";

/**
 * CV text extraction (spec 04 Req 8.1). Pure: bytes in, normalised text or a safe error code
 * out. Never logs or returns file content in errors.
 */

export const MAX_TEXT_CHARS = 200_000;
/** Refuse DOCX parts that would inflate beyond this (zip-bomb guard). */
const MAX_DOCX_XML_BYTES = 20 * 1024 * 1024;

export type ExtractionErrorCode =
  | "unsupported_type"
  | "content_mismatch"
  | "pdf_unreadable"
  | "pdf_encrypted"
  | "pdf_timeout"
  | "docx_unreadable"
  | "no_text"
  | "text_too_long";

export type ExtractionResult =
  | { ok: true; text: string; /** PDF pages; 1 for DOCX. */ pages: number }
  | { ok: false; code: ExtractionErrorCode };

/**
 * Normalise so spans and quotes always refer to the stored text (design.md): Unicode NFC,
 * LF line endings, no trailing spaces, runs of 3+ blank lines collapsed, trimmed.
 */
export function normalizeText(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00a0]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const XML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    }
    return XML_ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Paragraph text from WordprocessingML: one line per `<w:p>`, tabs and breaks kept. */
export function docxXmlToText(xml: string): string {
  const paragraphs = xml.match(/<w:p[\s>][\s\S]*?<\/w:p>|<w:p\/>/g) ?? [];
  return paragraphs
    .map((p) => {
      let line = "";
      for (const m of p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g)) {
        if (m[1] !== undefined) line += decodeXml(m[1]);
        else line += m[2] === "tab" ? "\t" : "\n";
      }
      return line;
    })
    .join("\n");
}

/** A PDF that takes longer than this to parse is refused (`pdf_timeout`). */
export const PDF_TIME_LIMIT_MS = 20_000;

/**
 * pdf.js runs in a worker thread with a time limit, so a crafted PDF can't block the event loop
 * (jobs, health checks) or run forever. The thread gets a copy of the bytes.
 */
function pdfText(bytes: Uint8Array, timeLimitMs = PDF_TIME_LIMIT_MS): Promise<ExtractionResult> {
  return new Promise((resolve) => {
    const worker = new Worker(new URL("./pdf-thread.mjs", import.meta.url), {
      workerData: { bytes: new Uint8Array(bytes) },
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    let done = false;
    const finish = (r: ExtractionResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(r);
    };
    const timer = setTimeout(() => finish({ ok: false, code: "pdf_timeout" }), timeLimitMs);
    worker.once("message", (m: ExtractionResult) => finish(m));
    worker.once("error", () => finish({ ok: false, code: "pdf_unreadable" }));
    worker.once("exit", () => finish({ ok: false, code: "pdf_unreadable" }));
  });
}

/** For tests: parse with a custom time limit. */
export const pdfTextWithLimit = pdfText;

function docxText(bytes: Uint8Array): ExtractionResult {
  let xml: Uint8Array | undefined;
  try {
    const files = unzipSync(bytes, {
      filter: (f) => f.name === "word/document.xml" && f.originalSize <= MAX_DOCX_XML_BYTES,
    });
    xml = files["word/document.xml"];
  } catch {
    return { ok: false, code: "docx_unreadable" };
  }
  if (!xml) return { ok: false, code: "docx_unreadable" };
  return { ok: true, text: docxXmlToText(strFromU8(xml)), pages: 1 };
}

export async function extractCvText(bytes: Uint8Array, mime: string): Promise<ExtractionResult> {
  const kind = cvKindForMime(mime);
  if (!kind) return { ok: false, code: "unsupported_type" };
  if (!matchesMagicBytes(kind, bytes)) return { ok: false, code: "content_mismatch" };
  const raw = kind === "pdf" ? await pdfText(bytes) : docxText(bytes);
  if (!raw.ok) return raw;
  const text = normalizeText(raw.text);
  if (text.length === 0) return { ok: false, code: "no_text" };
  if (text.length > MAX_TEXT_CHARS) return { ok: false, code: "text_too_long" };
  return { ok: true, text, pages: Math.max(1, raw.pages || 1) };
}

/**
 * CV file rules (spec 04 Req 7.1–7.2), shared by the upload route and the extraction worker.
 * The declared type, the magic bytes and the size must all agree before a file is stored.
 */

export const CV_MAX_BYTES = 10 * 1024 * 1024;

export const CV_MIME = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;

export type CvKind = keyof typeof CV_MIME;
export const CV_MIME_TYPES: readonly string[] = Object.values(CV_MIME);

export function cvKindForMime(mime: string): CvKind | null {
  if (mime === CV_MIME.pdf) return "pdf";
  if (mime === CV_MIME.docx) return "docx";
  return null;
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // "PK\x03\x04" (DOCX is a ZIP container)

function startsWith(bytes: Uint8Array, magic: number[]): boolean {
  return bytes.length >= magic.length && magic.every((b, i) => bytes[i] === b);
}

/**
 * True when the file's first bytes match its declared kind. A DOCX's inner structure
 * (`word/document.xml`) is checked by the extractor; this only checks the container.
 */
export function matchesMagicBytes(kind: CvKind, bytes: Uint8Array): boolean {
  return startsWith(bytes, kind === "pdf" ? PDF_MAGIC : ZIP_MAGIC);
}

/**
 * A safe display name for an uploaded file: no path, no control characters, at most 200
 * characters, and the extension the declared type implies.
 */
export function safeFileName(raw: string | null | undefined, kind: CvKind): string {
  const base = (raw ?? "")
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "")
    .trim()
    .slice(0, 200);
  const ext = `.${kind}`;
  if (!base || base === ext) return `cv${ext}`;
  return base.toLowerCase().endsWith(ext) ? base : `${base.slice(0, 200 - ext.length)}${ext}`;
}

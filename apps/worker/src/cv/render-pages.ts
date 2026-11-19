import { Worker } from "node:worker_threads";

/**
 * Render a PDF's first pages as JPEG data URLs for the OCR fallback (spec 04 Req 15.2), in a
 * worker thread with a time limit (same reason as text extraction: a crafted PDF can't block the
 * event loop). Never logs or returns file content in errors.
 */

export type RenderResult =
  | { ok: true; pages: string[]; totalPages: number }
  | { ok: false; code: "render_failed" | "render_timeout" | "pdf_encrypted" };

export const RENDER_TIME_LIMIT_MS = 30_000;

export function renderPdfPages(
  bytes: Uint8Array,
  opts: { maxPages: number; longSide?: number; timeLimitMs?: number },
): Promise<RenderResult> {
  return new Promise((resolve) => {
    const worker = new Worker(new URL("./render-thread.mjs", import.meta.url), {
      workerData: {
        bytes: new Uint8Array(bytes),
        maxPages: opts.maxPages,
        longSide: opts.longSide ?? 1_600,
      },
      resourceLimits: { maxOldGenerationSizeMb: 768 },
    });
    let done = false;
    const finish = (r: RenderResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void worker.terminate();
      resolve(r);
    };
    const timer = setTimeout(
      () => finish({ ok: false, code: "render_timeout" }),
      opts.timeLimitMs ?? RENDER_TIME_LIMIT_MS,
    );
    worker.once("message", (m: RenderResult) => finish(m));
    worker.once("error", () => finish({ ok: false, code: "render_failed" }));
    worker.once("exit", () => finish({ ok: false, code: "render_failed" }));
  });
}

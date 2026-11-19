// Page rendering for the CV OCR fallback (spec 04 Req 15.2, ADR-024), in a worker thread like
// text extraction: pdf.js and the canvas are CPU-bound, and the parent terminates this thread
// after a time limit. Pages become JPEG data URLs, at most `longSide` pixels on the long side.
// Plain JS so it runs the same under tsx, vitest and production.
import { parentPort, workerData } from "node:worker_threads";
import { getDocumentProxy, renderPageAsImage } from "unpdf";

const { bytes, maxPages, longSide } = workerData;

try {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const count = Math.min(pdf.numPages, maxPages);
  const pages = [];
  for (let n = 1; n <= count; n++) {
    const page = await pdf.getPage(n);
    const { width, height } = page.getViewport({ scale: 1 });
    const scale = Math.min(3, longSide / Math.max(width, height));
    pages.push(
      await renderPageAsImage(pdf, n, {
        canvasImport: () => import("@napi-rs/canvas"),
        scale,
        format: "jpeg",
        quality: 0.85,
        toDataURL: true,
      }),
    );
  }
  parentPort.postMessage({ ok: true, pages, totalPages: pdf.numPages });
} catch (err) {
  const name = err && typeof err === "object" && "name" in err ? String(err.name) : "";
  parentPort.postMessage({
    ok: false,
    code: name === "PasswordException" ? "pdf_encrypted" : "render_failed",
  });
}

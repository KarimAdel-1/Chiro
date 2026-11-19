// PDF text extraction in a worker thread (spec 04 follow-up from the 13 Nov review): pdf.js is
// CPU-bound, so a crafted PDF could block the worker's event loop. The parent terminates this
// thread after a time limit. Plain JS so it runs the same under tsx, vitest and production.
import { parentPort, workerData } from "node:worker_threads";
import { extractText } from "unpdf";

try {
  const { text, totalPages } = await extractText(new Uint8Array(workerData.bytes), {
    mergePages: true,
  });
  parentPort.postMessage({ ok: true, text, pages: totalPages });
} catch (err) {
  const name = err && typeof err === "object" && "name" in err ? String(err.name) : "";
  parentPort.postMessage({
    ok: false,
    code: name === "PasswordException" ? "pdf_encrypted" : "pdf_unreadable",
  });
}

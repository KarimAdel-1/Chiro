import type { WorkspaceContext } from "@ii/database";
import { z } from "zod";
import { isAiError } from "../errors";
import type { BudgetHandle } from "../gateway/budget";
import type { AiGateway } from "../gateway/gateway";
import type { AgentDefinition } from "../registry/agents";
import type { PromptRegistry } from "../registry/prompts";
import type {
  AnyWorkflowDefinition,
  LiveGraph,
  WorkflowRunner,
  WorkflowRuntime,
} from "../runtime/runner";

/**
 * CV OCR fallback (spec 04 Req 15, ADR-024): one vision call per page image through the
 * gateway (tier `vision`), inside a short-lived `cv.ocr` run, so each document has its own
 * budget, the workspace's daily and monthly limits apply, and every call is in the `llm_usage`
 * ledger. The page is data, never instructions (prompt `cv.ocr`); the output is validated here
 * and its text checked again by the worker. Failures return codes, never page content.
 */

export const CV_OCR = { id: "cv.ocr", version: 1 } as const;
/** Pages read per document (a CV is rarely longer; later pages are left out). */
export const MAX_OCR_PAGES = 5;
/** The whole document's cap; a page costs about a cent on the default `vision` model. */
export const OCR_BUDGET_USD = 0.1;
const MAX_PAGE_CHARS = 15_000;

export const OcrPageOutput = z.object({
  readable: z.boolean(),
  text: z.string().max(MAX_PAGE_CHARS),
});
export type OcrPageOutput = z.infer<typeof OcrPageOutput>;

export const cvOcrAgent: AgentDefinition = {
  ...CV_OCR,
  description: "Reads the text of one CV page image (scans, photos, broken text layers).",
  tier: "vision",
  prompt: { id: "cv.ocr", version: 1 },
  input: z.object({ page_label: z.string() }),
  output: OcrPageOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 6_000, maxOutputTokens: 4_000, maxCostUsd: 0.04 },
  timeoutMs: 60_000,
  retry: { maxAttempts: 2 },
  permissions: [],
};

/** Control characters other than tab and newline: a model can emit them and nothing needs them. */
// eslint-disable-next-line no-control-regex -- removing control characters is the point
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export type OcrPage = { ok: true; text: string } | { ok: false; code: string };
type OcrPagesInput = { pages: readonly string[] };

/**
 * Read one page image (also used by the `cv.ocr` eval). A failure is a code for that page;
 * cancellation still stops the run.
 */
export async function readCvPage(
  deps: { gateway: AiGateway; prompts: PromptRegistry },
  call: {
    workspace: WorkspaceContext;
    workflowRunId: string | null;
    budget: BudgetHandle;
    signal: AbortSignal;
  },
  dataUrl: string,
  page: { index: number; of: number },
): Promise<OcrPage> {
  const rendered = deps.prompts.render(CV_OCR.id, CV_OCR.version, {
    page_label: `Page ${page.index + 1} of ${page.of}.`,
  });
  try {
    const out = await deps.gateway.structured(
      {
        ...call,
        agent: CV_OCR,
        prompt: { id: rendered.id, version: rendered.version, hash: rendered.hash },
        timeoutMs: cvOcrAgent.timeoutMs,
        retry: cvOcrAgent.retry,
      },
      {
        tier: "vision",
        instructions: rendered.instructions,
        messages: [
          { role: "user", content: rendered.input, images: [{ dataUrl, detail: "high" }] },
        ],
        schema: OcrPageOutput,
        schemaName: "cv_page",
        maxOutputTokens: 4_000,
      },
    );
    const text = out.text.replace(CONTROL, "").trim();
    return out.readable && text ? { ok: true, text } : { ok: false, code: "unreadable" };
  } catch (err) {
    if (isAiError(err, "RUN_CANCELLED")) throw err;
    return { ok: false, code: isAiError(err) ? err.code : "error" };
  }
}

function ocrGraph(deps: { gateway: AiGateway; prompts: PromptRegistry }) {
  return (rt: WorkflowRuntime): LiveGraph => ({
    invoke: async (raw, config) => {
      const { input, budget } = raw as { input: OcrPagesInput; budget: BudgetHandle };
      const call = {
        workspace: rt.workspace,
        workflowRunId: rt.runId,
        budget,
        signal: config.signal ?? rt.signal,
      };
      const of = input.pages.length;
      const pages = await Promise.all(
        input.pages.map((p, index) => rt.limit(() => readCvPage(deps, call, p, { index, of }))),
      );
      return { pages };
    },
  });
}

/** `cv.ocr`: a live-mode run (no job, no checkpoints), one invoke per document. */
export function cvOcrWorkflow(deps: {
  gateway: AiGateway;
  prompts: PromptRegistry;
}): AnyWorkflowDefinition {
  return {
    type: "cv.ocr",
    mode: "live",
    input: z.strictObject({ documentId: z.uuid() }),
    budgetUsd: OCR_BUDGET_USD,
    maxConcurrency: 2,
    buildLive: ocrGraph(deps),
  };
}

export type OcrDocumentResult =
  | { ok: true; pages: OcrPage[]; costUsd: number }
  | { ok: false; code: "ocr_over_budget" | "ocr_busy" | "ocr_failed" };

/**
 * Read a document's page images: start the run (budget and workspace limits checked), read the
 * pages, finish the run. The caller decides whether the text is good enough.
 */
export async function ocrDocument(
  runner: WorkflowRunner,
  workspace: WorkspaceContext,
  documentId: string,
  pages: readonly string[],
  signal: AbortSignal = new AbortController().signal,
): Promise<OcrDocumentResult> {
  let run;
  try {
    run = await runner.startLive(
      workspace,
      "cv.ocr",
      { documentId },
      { idempotencyKey: `cv.ocr:${documentId}` },
    );
  } catch (err) {
    if (isAiError(err, "BUDGET_EXCEEDED")) return { ok: false, code: "ocr_over_budget" };
    if (isAiError(err, "CONCURRENCY_LIMIT")) return { ok: false, code: "ocr_busy" };
    if (isAiError(err)) return { ok: false, code: "ocr_failed" };
    throw err;
  }
  try {
    const out = (await run.invoke(
      { pages: pages.slice(0, MAX_OCR_PAGES) } satisfies OcrPagesInput,
      signal,
      OCR_BUDGET_USD,
    )) as { pages: OcrPage[] };
    const { actualCostUsd } = await run.finish("succeeded");
    return { ok: true, pages: out.pages, costUsd: actualCostUsd };
  } catch (err) {
    await run.finish("failed", isAiError(err) ? err.code : "error").catch(() => undefined);
    if (isAiError(err, "BUDGET_EXCEEDED")) return { ok: false, code: "ocr_over_budget" };
    if (isAiError(err)) return { ok: false, code: "ocr_failed" };
    throw err;
  }
}

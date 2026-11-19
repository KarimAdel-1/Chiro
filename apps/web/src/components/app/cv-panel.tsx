"use client";

import { CV_MAX_BYTES, CV_MIME_TYPES } from "@ii/shared";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import type { DocumentView } from "@/lib/views/candidates";
import { Icon } from "../icons";
import { FormError, PrimaryButton, SecondaryButton } from "./forms";
import { Panel, PanelHeader, Pill } from "./kit";

const STATUS: Record<
  DocumentView["status"],
  { label: string; tone: "grey" | "blue" | "green" | "red" }
> = {
  uploaded: { label: "Waiting for text extraction", tone: "blue" },
  extracting: { label: "Extracting text…", tone: "blue" },
  extracted: { label: "Text extracted", tone: "green" },
  extraction_failed: { label: "Couldn't read the file", tone: "red" },
};

const FAILURE: Record<string, string> = {
  no_text:
    "The file has no text layer (for example a scanned CV), and reading images needs AI, which isn't set up. Upload a text PDF or Word file.",
  pdf_encrypted: "The PDF is password-protected.",
  content_mismatch: "The file's content doesn't match its type.",
  text_too_long: "The file has more text than a CV usually has.",
  // The OCR fallback (spec 04 Req 15.5).
  ocr_unreadable:
    "The pages couldn't be read, even as images. Upload a sharper scan or a text PDF.",
  ocr_over_budget:
    "The file needs reading as images, and this workspace reached its AI spend limit. Upload a text PDF or Word file, or try again tomorrow.",
  ocr_busy: "The file needs reading as images and the AI was busy. Upload it again in a minute.",
  ocr_failed: "Reading the pages as images failed. Upload the file again, or a text PDF.",
  render_failed: "The PDF's pages couldn't be opened. Upload it again, or a Word file.",
  render_timeout: "The PDF took too long to open. Upload a smaller or simpler file.",
};

/** AI parsing of an extracted CV (spec 04 Req 8.4). */
const ANALYSIS: Record<string, string> = {
  ai_budget_exceeded: "This workspace reached its AI spend limit, so the CV wasn't analysed.",
  ai_busy: "The AI was busy, so the CV wasn't analysed. Upload it again in a minute.",
  PROFILE_EMPTY: "No facts could be matched to the CV's text. Review the profile by hand.",
  DOCUMENT_NOT_EXTRACTED: "The CV's text wasn't available.",
};
const analysisFailure = (code: string | null) =>
  (code && ANALYSIS[code]) ??
  "The CV couldn't be analysed. Upload it again, or add the profile by hand.";

const dateFmt = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const kb = (n: number) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`;

/**
 * CV upload and status (Req 7). The file goes to our API as the raw request body; the server
 * checks type, magic bytes and size, stores it privately and queues text extraction. While a CV
 * is being processed the page refreshes itself every few seconds.
 */
export function CvPanel({
  workspaceId,
  candidateId,
  documents,
  canUpload,
  aiEnabled = false,
}: {
  workspaceId: string;
  candidateId: string;
  documents: DocumentView[];
  canUpload: boolean;
  /** AI parsing runs in this deployment; show its progress. */
  aiEnabled?: boolean;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const processing = documents.some(
    (d) =>
      d.status === "uploaded" ||
      d.status === "extracting" ||
      (aiEnabled && (d.analysis?.state === "running" || d.analysis?.state === "waiting")),
  );

  useEffect(() => {
    if (!processing) return;
    const t = window.setInterval(() => router.refresh(), 3000);
    return () => window.clearInterval(t);
  }, [processing, router]);

  async function upload(file: File) {
    setError(null);
    if (!CV_MIME_TYPES.includes(file.type)) return setError("Upload a PDF or Word (.docx) file.");
    if (file.size > CV_MAX_BYTES) return setError("The file is larger than 10 MB.");
    setPending("upload");
    let res: Response;
    try {
      res = await fetch(`/api/v1/workspaces/${workspaceId}/candidates/${candidateId}/documents`, {
        method: "POST",
        body: file,
        headers: { "content-type": file.type, "x-file-name": encodeURIComponent(file.name) },
        credentials: "same-origin",
      });
    } catch {
      setPending(null);
      return setError("Can't reach the server. Check your connection.");
    }
    setPending(null);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      return setError(body?.error?.message ?? "The upload failed. Try again.");
    }
    router.refresh();
  }

  async function view(id: string) {
    setPending(id);
    setError(null);
    const res = await api<{ url: string }>(
      `/workspaces/${workspaceId}/candidates/${candidateId}/documents/${id}/url`,
    );
    setPending(null);
    if (!res.ok) return setError(res.error.message);
    window.open(res.data.url, "_blank", "noopener,noreferrer");
  }

  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title="CV"
        subtitle="PDF or Word, up to 10 MB. Stored privately."
        action={
          canUpload ? (
            <>
              <input
                ref={input}
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="sr-only"
                aria-label="Choose a CV file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void upload(file);
                }}
              />
              <PrimaryButton onClick={() => input.current?.click()} disabled={pending === "upload"}>
                <Icon name="upload" className="h-4 w-4" />
                {pending === "upload"
                  ? "Uploading…"
                  : documents.length
                    ? "Upload new"
                    : "Upload CV"}
              </PrimaryButton>
            </>
          ) : undefined
        }
      />
      {error ? (
        <div className="mt-4">
          <FormError>{error}</FormError>
        </div>
      ) : null}
      {documents.length === 0 ? (
        <p className="mt-4 rounded-2xl border border-dashed border-line p-6 text-center text-[13px] text-subtle">
          No CV uploaded yet.
        </p>
      ) : (
        <ul className="mt-4 space-y-2">
          {documents.map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap items-center gap-3 rounded-2xl border border-line/70 bg-white/80 p-3"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface">
                <Icon name="doc" className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1 text-[13px]">
                <p className="truncate font-medium">{d.originalName}</p>
                <p className="text-[12px] text-subtle">
                  {kb(d.sizeBytes)} · {dateFmt.format(new Date(d.createdAt))}
                </p>
                {aiEnabled &&
                d.analysis &&
                (d.analysis.state === "failed" || d.analysis.state === "refused") ? (
                  <p className="mt-1 text-[12px] text-danger">{analysisFailure(d.analysis.code)}</p>
                ) : null}
                {d.textSource === "ocr" ? (
                  <p className="mt-1 text-[12px] text-subtle">
                    Text read with OCR: the file had no usable text. Check names and dates against
                    the original.
                  </p>
                ) : null}
                {d.textWarning ? (
                  <p className="mt-1 text-[12px] text-warning">
                    The file&apos;s text may be out of order or incomplete. Check the profile
                    against the original.
                  </p>
                ) : null}
                {d.status === "extraction_failed" && d.errorCode ? (
                  <p className="mt-1 text-[12px] text-danger">
                    {FAILURE[d.errorCode] ?? "Try uploading the file again."}
                  </p>
                ) : null}
              </div>
              {aiEnabled &&
              d.analysis &&
              d.analysis.state !== "failed" &&
              d.analysis.state !== "refused" ? (
                <Pill
                  tone={d.analysis.state === "done" ? "green" : "violet"}
                  dot={d.analysis.state !== "done"}
                >
                  {d.analysis.state === "done" ? "Profile ready" : "Analysing CV…"}
                </Pill>
              ) : (
                <Pill tone={STATUS[d.status].tone} dot={d.status !== "extracted"}>
                  {d.textSource === "ocr" ? "Text read with OCR" : STATUS[d.status].label}
                </Pill>
              )}
              <SecondaryButton onClick={() => view(d.id)} disabled={pending === d.id}>
                {pending === d.id ? "Opening…" : "View original"}
              </SecondaryButton>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

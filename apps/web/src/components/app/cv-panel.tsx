"use client";

import { CV_MAX_BYTES, CV_MIME_TYPES } from "@ii/shared";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import type { DocumentView } from "@/lib/views/candidates";
import { Icon } from "../icons";
import { FormError, PrimaryButton, SecondaryButton } from "./forms";
import { Panel, PanelHeader, Pill } from "./kit";

const STATUS: Record<DocumentView["status"], { tone: "grey" | "blue" | "green" | "red" }> = {
  uploaded: { tone: "blue" },
  extracting: { tone: "blue" },
  extracted: { tone: "green" },
  extraction_failed: { tone: "red" },
};

const FAILURE = new Set([
  "no_text",
  "pdf_encrypted",
  "content_mismatch",
  "text_too_long",
  "ocr_unreadable",
  "ocr_over_budget",
  "ocr_busy",
  "ocr_failed",
  "render_failed",
  "render_timeout",
]);

/** AI parsing of an extracted CV (spec 04 Req 8.4). */
const ANALYSIS = new Set([
  "ai_budget_exceeded",
  "ai_busy",
  "PROFILE_EMPTY",
  "DOCUMENT_NOT_EXTRACTED",
]);

const dateFmtFor = (locale: string) =>
  new Intl.DateTimeFormat(locale === "en" ? undefined : locale, {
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
  const t = useTranslations("cv");
  const dateFmt = dateFmtFor(useLocale());
  const analysisFailure = (code: string | null) =>
    code && ANALYSIS.has(code) ? t(`analysis.${code}`) : t("analysis.default");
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
    if (!CV_MIME_TYPES.includes(file.type)) return setError(t("wrongType"));
    if (file.size > CV_MAX_BYTES) return setError(t("tooLarge"));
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
      return setError(t("offline"));
    }
    setPending(null);
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      return setError(body?.error?.message ?? t("uploadFailed"));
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
        title={t("title")}
        subtitle={t("subtitle")}
        action={
          canUpload ? (
            <>
              <input
                ref={input}
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="sr-only"
                aria-label={t("choose")}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void upload(file);
                }}
              />
              <PrimaryButton onClick={() => input.current?.click()} disabled={pending === "upload"}>
                <Icon name="upload" className="h-4 w-4" />
                {pending === "upload"
                  ? t("uploading")
                  : documents.length
                    ? t("uploadNew")
                    : t("upload")}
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
          {t("none")}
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
                  <p className="mt-1 text-[12px] text-subtle">{t("ocrNote")}</p>
                ) : null}
                {d.textWarning ? (
                  <p className="mt-1 text-[12px] text-warning">{t("textWarning")}</p>
                ) : null}
                {d.status === "extraction_failed" && d.errorCode ? (
                  <p className="mt-1 text-[12px] text-danger">
                    {FAILURE.has(d.errorCode) ? t(`failure.${d.errorCode}`) : t("tryAgain")}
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
                  {d.analysis.state === "done" ? t("profileReady") : t("analysing")}
                </Pill>
              ) : (
                <Pill tone={STATUS[d.status].tone} dot={d.status !== "extracted"}>
                  {d.textSource === "ocr" ? t("ocr") : t(`status.${d.status}`)}
                </Pill>
              )}
              <SecondaryButton onClick={() => view(d.id)} disabled={pending === d.id}>
                {pending === d.id ? t("opening") : t("view")}
              </SecondaryButton>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

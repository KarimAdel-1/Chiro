"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import type { CvAnalysisView } from "@/lib/views/interviews";
import { Icon } from "../icons";
import { FormError, SecondaryButton } from "./forms";
import { Pill } from "./kit";
import { CoverageList } from "./prep-plan";
import { prepErrorMessage } from "./prep-status";

/**
 * "CV vs requirements" for one application (spec 05 Req 11): the CV coverage of its latest plan
 * or analysis, labelled AI generated. No score, percentage, ranking, sort or filter. Hiring
 * managers see that it's for interviewers (D3). "Analyse CV against this role" starts the
 * coverage-only workflow for people with `interviews.manage`, when AI is configured.
 */
export function CvCoverage({
  workspaceId,
  applicationId,
  initial,
  canAnalyse,
  aiEnabled,
}: {
  workspaceId: string;
  applicationId: string;
  /** Loaded by the server component; `null` makes the panel fetch it (the drawer). */
  initial: CvAnalysisView | null;
  canAnalyse: boolean;
  aiEnabled: boolean;
}) {
  const [view, setView] = useState<CvAnalysisView | null>(initial);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const path = `/workspaces/${workspaceId}/applications/${applicationId}/cv-analysis`;

  const reload = useCallback(async () => {
    const res = await api<CvAnalysisView>(path);
    if (res.ok) setView(res.data);
    else setLoadError(res.error.message);
  }, [path]);

  useEffect(() => {
    if (initial === null) void reload();
  }, [initial, reload]);

  const status = view?.visible ? view.prepStatus.status : null;
  const running = status === "queued" || status === "running";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void reload(), 3_000);
    return () => clearInterval(t);
  }, [running, reload]);

  async function analyse() {
    setPending(true);
    setError(null);
    const res = await api(path, { method: "POST" });
    setPending(false);
    if (!res.ok) return setError(res.error.message);
    await reload();
  }

  if (loadError) return <p className="mt-4 text-[13px] text-danger">{loadError}</p>;
  if (!view) return <p className="mt-4 text-[13px] text-subtle">Loading…</p>;
  if (!view.visible) {
    return (
      <p className="mt-4 rounded-2xl border border-dashed border-line p-4 text-[12.5px] text-subtle">
        For interviewers. CV coverage is part of interview prep.
      </p>
    );
  }
  if (view.requirements.length === 0) {
    return <p className="mt-4 text-[13px] text-subtle">This role has no requirements yet.</p>;
  }
  const analysed = view.coverage.length > 0;
  return (
    <div className="mt-4">
      {analysed ? (
        <div className="flex flex-wrap items-center gap-2">
          {view.origin === "seed" ? (
            <Pill dot={false}>Seeded</Pill>
          ) : (
            <Pill tone="violet" dot={false}>
              AI generated
            </Pill>
          )}
          <span className="text-[12px] text-subtle">Cites the CV line it relies on</span>
        </div>
      ) : null}
      {analysed ? (
        <CoverageList coverage={view.coverage} requirements={view.requirements} />
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px] xl:grid-cols-3">
            {view.requirements.map((r) => (
              <li key={r.id} className="flex min-w-0 items-center gap-2 text-subtle">
                <span className="h-4 w-4 shrink-0 rounded-full border border-dashed border-line-strong" />
                <span className="truncate">{r.text}</span>
              </li>
            ))}
          </ul>
          <p className="mt-5 rounded-2xl border border-dashed border-line p-4 text-[12.5px] text-subtle">
            Not analysed yet. Interview prep compares the CV with each requirement and cites the CV
            line it relies on.
          </p>
        </>
      )}
      {view.prepStatus.status === "failed" ? (
        <div className="mt-3">
          <FormError>{prepErrorMessage(view.prepStatus.errorCode)}</FormError>
        </div>
      ) : null}
      {error ? (
        <div className="mt-3">
          <FormError>{error}</FormError>
        </div>
      ) : null}
      {canAnalyse && aiEnabled ? (
        <div className="mt-4">
          {running ? (
            <p role="status" className="flex items-center gap-2 text-[13px] text-muted">
              <span className="h-2 w-2 animate-pulse-soft rounded-full bg-accent" />
              Analysing the CV against this role…
            </p>
          ) : (
            <SecondaryButton disabled={pending} onClick={analyse}>
              <Icon name="bolt" className="h-4 w-4" />
              {pending ? "Starting…" : analysed ? "Analyse again" : "Analyse CV against this role"}
            </SecondaryButton>
          )}
        </div>
      ) : null}
    </div>
  );
}

"use client";

import { RATING_LABELS } from "@ii/shared";
import { motion } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import type { ComparisonView } from "@/server/services/comparison";
import { Icon } from "../icons";
import { Avatar } from "../marketing/animated/kit";
import { EASE_OUT } from "../motion/reveal";
import { Panel, PanelHeader } from "./kit";
import { ScoreRing } from "./score-ring";

/**
 * Side-by-side confirmed ratings (spec 03 Req 8, D14). Candidates stay in the order people chose;
 * nothing is ranked or highlighted, and the summary only describes differences.
 */
export function ComparisonGrid({
  workspaceId,
  base,
  initial,
}: {
  workspaceId: string;
  base: string;
  initial: ComparisonView;
}) {
  const [view, setView] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const ids = view.candidates.map((c) => c.applicationId);
  const path = `/workspaces/${workspaceId}/roles/${view.role.id}/comparison`;

  const refresh = useCallback(async () => {
    const res = await api<ComparisonView>(`${path}?apps=${ids.join(",")}`);
    if (res.ok) setView(res.data);
  }, [path, ids]);

  useEffect(() => {
    if (view.state !== "running") return;
    const t = setInterval(() => void refresh(), 3_000);
    return () => clearInterval(t);
  }, [view.state, refresh]);

  async function summarise() {
    setError(null);
    const res = await api<ComparisonView>(path, { method: "POST", body: { applicationIds: ids } });
    if (!res.ok) return setError(res.error.message);
    setView(res.data);
  }

  const diff = new Map((view.summary?.competencies ?? []).map((c) => [c.id, c]));
  const cols = `minmax(150px,1fr) repeat(${view.candidates.length}, minmax(140px,1fr))`;

  return (
    <div className="mx-auto grid max-w-[1280px] grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex items-center gap-2 text-[13px]">
        <Link
          href={`${base}/candidates?role=${view.role.id}`}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-line/70 bg-white"
        >
          <Icon name="arrowRight" className="h-4 w-4 rotate-180" />
          <span className="sr-only">Back to candidates</span>
        </Link>
        <span className="ml-2 text-subtle">
          {view.role.title} / <span className="text-ink">Compare</span>
        </span>
      </div>

      <Panel className="p-5 sm:p-6">
        <PanelHeader
          title={`Compare candidates · ${view.role.title}`}
          subtitle="Confirmed ratings only, in the order you picked. Kiviro never ranks candidates or picks one; your team decides."
          action={
            view.canSummarise ? (
              <button
                type="button"
                onClick={() => void summarise()}
                className="h-10 rounded-full bg-ink px-4 text-[13px] font-medium text-white"
              >
                Summarise differences
              </button>
            ) : view.state === "running" ? (
              <span className="text-[13px] text-muted">Summarising…</span>
            ) : null
          }
        />
        {error ? <p className="mt-3 text-[13px] text-danger">{error}</p> : null}

        <div className="mt-6 overflow-x-auto">
          <div className="min-w-[560px]">
            <div
              className="grid items-end gap-3 border-b border-line pb-4"
              style={{ gridTemplateColumns: cols }}
            >
              <span className="text-[12px] text-subtle">Competency · weight</span>
              {view.candidates.map((c) => (
                <div key={c.key} className="flex items-center gap-2.5">
                  <Avatar name={c.name} size={34} />
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-medium">{c.name}</p>
                    <p className="text-[11.5px] text-subtle">
                      {c.score === null ? "Insufficient evidence" : `Score ${c.score}`} ·{" "}
                      {Math.round(c.coverage * 100)}%
                    </p>
                    {c.knockOutFlags.length ? (
                      <p className="text-[11px] text-[#b42318]">
                        {c.knockOutFlags.length} knock-out flag(s)
                      </p>
                    ) : null}
                  </div>
                  <ScoreRing
                    value={c.score}
                    size={36}
                    stroke={4}
                    className="ml-auto hidden lg:block"
                  />
                </div>
              ))}
            </div>
            {view.competencies.map((comp) => {
              const d = diff.get(comp.id);
              return (
                <div key={comp.id} className="border-b border-line/60 py-3.5 last:border-0">
                  <div className="grid items-center gap-3" style={{ gridTemplateColumns: cols }}>
                    <span className="text-[13px]">
                      {comp.label} <span className="text-subtle">· {comp.weight}</span>
                    </span>
                    {view.candidates.map((c) => {
                      const l = c.levels[comp.id];
                      return (
                        <div key={c.key} className="grid gap-1.5">
                          <span className="text-[12.5px] text-muted">
                            {l ? RATING_LABELS[l.level] : "No confirmed rating"}
                          </span>
                          <span className="block h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
                            <motion.span
                              className="block h-full rounded-full bg-ink"
                              initial={{ width: 0 }}
                              animate={{ width: `${l?.points ?? 0}%` }}
                              transition={{ duration: 0.6, ease: EASE_OUT }}
                            />
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  {d?.differences ? (
                    <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                      {d.differences}
                      {d.missing.length ? (
                        <span className="text-subtle">
                          {" "}
                          No confirmed evidence for{" "}
                          {d.missing
                            .map((k) => view.candidates.find((c) => c.key === k)?.name ?? k)
                            .join(", ")}
                          .
                        </span>
                      ) : null}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
        {view.summary ? (
          <p className="mt-4 text-[11.5px] text-subtle">
            Summary drafted by AI from the confirmed ratings and their quotes. It describes
            differences only.
          </p>
        ) : null}
      </Panel>
    </div>
  );
}

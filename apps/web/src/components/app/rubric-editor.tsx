"use client";

import { ANCHOR_LABELS, ANCHOR_LEVELS, type AnchorLevel } from "@ii/shared";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import type {
  AiDraftView,
  CompetencySourceView,
  CompetencyView,
  RubricView,
} from "@/lib/views/roles";
import { Icon } from "../icons";
import { FormError, PrimaryButton, SecondaryButton } from "./forms";
import { Panel, PanelHeader, Pill } from "./kit";
import { IconButton } from "./requirements-editor";

type Draft = {
  key: string;
  name: string;
  description: string;
  indicators: string;
  anchors: Record<AnchorLevel, string>;
  defaultWeight: number;
  /** Kept through edits, so an edited AI draft still says where each competency came from. */
  sources: CompetencySourceView[];
};

let seq = 0;
const toDrafts = (list: CompetencyView[]): Draft[] =>
  list.map((c) => ({
    key: c.id,
    name: c.name,
    description: c.description,
    indicators: c.indicators.join("\n"),
    anchors: { ...c.anchors },
    defaultWeight: c.defaultWeight,
    sources: c.sources,
  }));
const blank = (): Draft => ({
  key: `new-${++seq}`,
  name: "",
  description: "",
  indicators: "",
  anchors: { below: "", partially_meets: "", meets: "", exceeds: "" },
  defaultWeight: 1,
  sources: [],
});
const toBody = (d: Draft[]) =>
  d.map((c) => ({
    name: c.name.trim(),
    description: c.description.trim(),
    indicators: c.indicators
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
    anchors: Object.fromEntries(ANCHOR_LEVELS.map((l) => [l, c.anchors[l].trim()])),
    defaultWeight: c.defaultWeight,
    sources: c.sources.map((s) =>
      s.kind === "requirement"
        ? { kind: s.kind, requirementId: s.requirementId }
        : { kind: s.kind, charStart: s.charStart, charEnd: s.charEnd },
    ),
  }));

const dateFmt = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const input =
  "w-full rounded-xl border border-line bg-white px-3 py-2 text-[16px] outline-none transition-colors placeholder:text-subtle focus:border-accent focus:ring-2 focus:ring-accent/25 sm:text-[13px]";

/**
 * Versioned competency rubric (Req 4). Only the latest version can change, and only while it's
 * an unlocked draft; published or locked versions are read-only and "New version" copies them.
 */
export function RubricEditor({
  workspaceId,
  roleId,
  rubric,
  editable,
  aiEnabled = false,
}: {
  workspaceId: string;
  roleId: string;
  rubric: RubricView;
  editable: boolean;
  /** Show "Draft with AI" (the deployment has AI configured). */
  aiEnabled?: boolean;
}) {
  const router = useRouter();
  const latest = rubric.latest;
  const isDraft = Boolean(latest && latest.status === "draft" && !latest.locked);
  const canEdit = editable && isDraft;
  const [drafts, setDrafts] = useState<Draft[]>(() => toDrafts(latest?.competencies ?? []));
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dirty =
    JSON.stringify(toBody(drafts)) !== JSON.stringify(toBody(toDrafts(latest?.competencies ?? [])));

  const path = `/workspaces/${workspaceId}/roles/${roleId}/rubric/versions`;
  async function call(
    key: string,
    run: () => Promise<{ ok: boolean; error?: { message: string } }>,
  ) {
    setPending(key);
    setError(null);
    const res = await run();
    setPending(null);
    if (!res.ok) setError(res.error?.message ?? "Something went wrong.");
    else router.refresh();
    return res.ok;
  }
  const update = (key: string, patch: Partial<Draft>) =>
    setDrafts((list) => list.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const move = (i: number, by: -1 | 1) =>
    setDrafts((list) => {
      const next = [...list];
      const [d] = next.splice(i, 1);
      next.splice(i + by, 0, d!);
      return next;
    });

  if (!latest) {
    return (
      <Panel className="p-5 sm:p-6">
        <PanelHeader title="Rubric" subtitle="Competencies and what each level looks like" />
        <div className="mt-4 rounded-2xl border border-dashed border-line p-8 text-center">
          <p className="text-[13px] text-subtle">
            No rubric yet. Interviews for this role are assessed against it.
          </p>
          {editable ? (
            <div className="mt-4 flex justify-center">
              <PrimaryButton
                disabled={pending !== null}
                onClick={() => call("create", () => api(path, { method: "POST" }))}
              >
                {pending === "create" ? "Creating…" : "Start a rubric"}
              </PrimaryButton>
            </div>
          ) : null}
          {editable && aiEnabled ? (
            <div className="mt-3 flex justify-center">
              <AiDraftControl
                workspaceId={workspaceId}
                roleId={roleId}
                aiDraft={rubric.aiDraft}
                disabled={pending !== null}
              />
            </div>
          ) : null}
        </div>
        {error ? (
          <div className="mt-4">
            <FormError>{error}</FormError>
          </div>
        ) : null}
      </Panel>
    );
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Panel className="p-5 sm:p-6">
        <PanelHeader
          title={`Rubric · version ${latest.version}`}
          subtitle={
            latest.locked
              ? "In use by an interview: locked"
              : latest.status === "published"
                ? `Published ${latest.publishedAt ? dateFmt.format(new Date(latest.publishedAt)) : ""}`
                : "Draft: not used by interviews yet"
          }
          action={
            <div className="flex flex-wrap justify-end gap-1.5">
              {latest.origin === "ai" && latest.status === "draft" ? (
                <Pill tone="violet" dot={false}>
                  AI draft · review before publishing
                </Pill>
              ) : null}
              <Pill
                tone={latest.locked ? "grey" : latest.status === "published" ? "green" : "amber"}
                dot={false}
              >
                {latest.locked ? "Locked" : latest.status === "published" ? "Published" : "Draft"}
              </Pill>
            </div>
          }
        />
        {error ? (
          <div className="mt-4">
            <FormError>{error}</FormError>
          </div>
        ) : null}
        {editable ? (
          <div className="mt-4 flex flex-wrap gap-2">
            {canEdit ? (
              <>
                <PrimaryButton
                  disabled={!dirty || pending !== null}
                  onClick={() =>
                    call("save", () =>
                      api(`${path}/${latest.id}`, {
                        method: "PUT",
                        body: { competencies: toBody(drafts) },
                      }),
                    )
                  }
                >
                  {pending === "save" ? "Saving…" : "Save draft"}
                </PrimaryButton>
                <SecondaryButton
                  disabled={dirty || drafts.length === 0 || pending !== null}
                  title={dirty ? "Save the draft first" : undefined}
                  onClick={() =>
                    call("publish", () => api(`${path}/${latest.id}/publish`, { method: "POST" }))
                  }
                >
                  {pending === "publish" ? "Publishing…" : "Publish"}
                </SecondaryButton>
              </>
            ) : (
              <SecondaryButton
                disabled={pending !== null}
                onClick={() => call("version", () => api(path, { method: "POST" }))}
              >
                {pending === "version" ? "Creating…" : "New version"}
              </SecondaryButton>
            )}
            {!canEdit && aiEnabled ? (
              <AiDraftControl
                workspaceId={workspaceId}
                roleId={roleId}
                aiDraft={rubric.aiDraft}
                disabled={pending !== null}
              />
            ) : null}
          </div>
        ) : null}
      </Panel>

      {drafts.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line p-6 text-center text-[13px] text-subtle">
          No competencies yet.
          {canEdit ? " Add the skills and behaviours interviews should assess." : ""}
        </p>
      ) : null}

      {drafts.map((d, i) => (
        <Panel key={d.key} className="p-5 sm:p-6">
          {canEdit ? (
            <div className="grid gap-3">
              <div className="flex items-center gap-2">
                <label className="min-w-0 flex-1">
                  <span className="sr-only">Competency name</span>
                  <input
                    value={d.name}
                    maxLength={100}
                    placeholder="Competency, e.g. Database design"
                    onChange={(e) => update(d.key, { name: e.target.value })}
                    className={`${input} text-[16px] font-medium sm:text-[15px]`}
                  />
                </label>
                <IconButton
                  icon="chevronDown"
                  label="Move up"
                  className="rotate-180"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                />
                <IconButton
                  icon="chevronDown"
                  label="Move down"
                  disabled={i === drafts.length - 1}
                  onClick={() => move(i, 1)}
                />
                <IconButton
                  icon="close"
                  label="Remove competency"
                  onClick={() => setDrafts((l) => l.filter((x) => x.key !== d.key))}
                />
              </div>
              <label>
                <span className="text-[12px] text-subtle">Description</span>
                <textarea
                  value={d.description}
                  rows={2}
                  maxLength={1000}
                  onChange={(e) => update(d.key, { description: e.target.value })}
                  className={`${input} mt-1`}
                />
              </label>
              <label>
                <span className="text-[12px] text-subtle">
                  Observable indicators (one per line)
                </span>
                <textarea
                  value={d.indicators}
                  rows={2}
                  onChange={(e) => update(d.key, { indicators: e.target.value })}
                  className={`${input} mt-1`}
                />
              </label>
              <div className="grid gap-2 sm:grid-cols-2">
                {ANCHOR_LEVELS.map((l) => (
                  <label key={l}>
                    <span className="text-[12px] text-subtle">{ANCHOR_LABELS[l]}</span>
                    <textarea
                      value={d.anchors[l]}
                      rows={2}
                      maxLength={600}
                      onChange={(e) =>
                        update(d.key, { anchors: { ...d.anchors, [l]: e.target.value } })
                      }
                      className={`${input} mt-1`}
                    />
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-3 text-[13px]">
                <span className="text-subtle">Default weight</span>
                <div className="flex items-center gap-1 rounded-full border border-line bg-white p-1">
                  <button
                    type="button"
                    aria-label="Lower weight"
                    disabled={d.defaultWeight <= 1}
                    onClick={() => update(d.key, { defaultWeight: d.defaultWeight - 1 })}
                    className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-surface disabled:opacity-30"
                  >
                    −
                  </button>
                  <span className="w-6 text-center font-medium tabular-nums" aria-live="polite">
                    {d.defaultWeight}
                  </span>
                  <button
                    type="button"
                    aria-label="Raise weight"
                    disabled={d.defaultWeight >= 10}
                    onClick={() => update(d.key, { defaultWeight: d.defaultWeight + 1 })}
                    className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-surface disabled:opacity-30"
                  >
                    +
                  </button>
                </div>
              </div>
              <SourceList sources={d.sources} />
            </div>
          ) : (
            <>
              <PanelHeader
                title={d.name}
                subtitle={d.description || undefined}
                action={<Pill dot={false}>×{d.defaultWeight}</Pill>}
              />
              {d.indicators ? (
                <ul className="mt-3 space-y-1 text-[12.5px] text-muted">
                  {d.indicators
                    .split("\n")
                    .filter(Boolean)
                    .map((t) => (
                      <li key={t} className="flex gap-2">
                        <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-subtle" />
                        {t}
                      </li>
                    ))}
                </ul>
              ) : null}
              <dl className="mt-4 grid gap-2 sm:grid-cols-2">
                {ANCHOR_LEVELS.map((l) => (
                  <div key={l} className="rounded-2xl border border-line/70 bg-white/80 p-3">
                    <dt className="text-[12px] font-medium">{ANCHOR_LABELS[l]}</dt>
                    <dd className="mt-1 text-[12.5px] leading-relaxed text-muted">
                      {d.anchors[l]}
                    </dd>
                  </div>
                ))}
              </dl>
              <SourceList sources={d.sources} />
            </>
          )}
        </Panel>
      ))}

      {canEdit ? (
        <div>
          <SecondaryButton onClick={() => setDrafts((l) => [...l, blank()])}>
            <Icon name="plus" className="h-4 w-4" /> Add competency
          </SecondaryButton>
        </div>
      ) : null}

      {rubric.versions.length > 1 ? (
        <Panel className="p-5 sm:p-6">
          <PanelHeader title="Versions" subtitle="Interviews keep the version they used" />
          <ul className="mt-3 divide-y divide-line text-[13px]">
            {rubric.versions.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-3 py-2.5">
                <span>Version {v.version}</span>
                <span className="text-subtle">
                  {v.locked ? "Locked" : v.status === "published" ? "Published" : "Draft"} ·{" "}
                  {dateFmt.format(new Date(v.createdAt))}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

const AI_ERRORS: Record<string, string> = {
  ROLE_HAS_NO_CONTENT: "Add a job description or requirements, then try again.",
  RUBRIC_DRAFT_EMPTY:
    "The AI draft had no competencies citing this role's requirements or job description, so nothing was saved. Add more detail and try again, or write the rubric by hand.",
  RUBRIC_DRAFT_EXISTS:
    "Someone started a draft while the AI was working, so the AI draft wasn't saved.",
  SAFETY_CHECK_UNAVAILABLE: "The safety check couldn't run, so nothing was saved. Try again.",
  BUDGET_EXCEEDED:
    "The AI draft reached its spending limit before it finished. Write the rubric by hand.",
  AGENT_NOT_ALLOWED: "You no longer have permission to change this role's rubric.",
};
const aiErrorMessage = (code: string | null) =>
  (code && AI_ERRORS[code]) ??
  "The AI draft didn't finish. Try again, or write the rubric by hand.";

/**
 * "Draft with AI" (spec 04 Req 5): starts the worker's `rubric.draft` workflow, then refreshes
 * the page every few seconds until the new draft version (or a clear failure) appears.
 */
function AiDraftControl({
  workspaceId,
  roleId,
  aiDraft,
  disabled,
}: {
  workspaceId: string;
  roleId: string;
  aiDraft: AiDraftView | null;
  disabled: boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = aiDraft?.status === "queued" || aiDraft?.status === "running";

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => router.refresh(), 3_000);
    return () => clearInterval(t);
  }, [running, router]);

  async function start() {
    setPending(true);
    setError(null);
    const res = await api(`/workspaces/${workspaceId}/roles/${roleId}/rubric/draft-with-ai`, {
      method: "POST",
      body: { requestId: crypto.randomUUID() },
    });
    setPending(false);
    if (!res.ok) setError(res.error.message);
    else router.refresh();
  }

  return (
    <div className="grid gap-2">
      {running ? (
        <div className="flex items-center gap-2 text-[13px] text-muted" role="status">
          <Pill tone="violet">Drafting with AI…</Pill>
          <span>The draft appears here when it's ready. You can leave this page.</span>
        </div>
      ) : (
        <div>
          <SecondaryButton disabled={disabled || pending} onClick={start}>
            <Icon name="bolt" className="h-4 w-4" /> {pending ? "Starting…" : "Draft with AI"}
          </SecondaryButton>
        </div>
      )}
      {error ? <FormError>{error}</FormError> : null}
      {!running && aiDraft?.status === "failed" ? (
        <FormError>{aiErrorMessage(aiDraft.errorCode)}</FormError>
      ) : null}
    </div>
  );
}

/** Where a drafted competency came from: requirement text or a job-description excerpt. */
function SourceList({ sources }: { sources: CompetencySourceView[] }) {
  if (sources.length === 0) return null;
  const clip = (s: string) => (s.length > 110 ? `${s.slice(0, 107)}…` : s);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[12px]">
      <span className="text-subtle">Based on</span>
      {sources.map((s) => (
        <span
          key={s.kind === "requirement" ? s.requirementId : `${s.charStart}-${s.charEnd}`}
          className="max-w-full truncate rounded-full border border-line bg-white/80 px-2.5 py-0.5 text-muted"
          title={s.text}
        >
          {s.kind === "requirement" ? "Requirement" : "Job description"}: “{clip(s.text)}”
        </span>
      ))}
    </div>
  );
}

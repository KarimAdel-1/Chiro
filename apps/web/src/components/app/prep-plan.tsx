"use client";

import { ANCHOR_LABELS, PLAN_QUESTION_LIMIT } from "@ii/shared";
import type {
  CoverageEntry,
  KeyPoint,
  PlanItemView,
  PlanQuestionKind,
  SourceRef,
} from "@ii/validation";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { api, type ApiError } from "@/lib/api-client";
import type {
  InterviewContextView,
  InterviewCvView,
  PlanPayloadView,
} from "@/lib/views/interviews";
import { Icon } from "../icons";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import {
  Dialog,
  FormError,
  PrimaryButton,
  SecondaryButton,
  SelectInput,
  TextArea,
  TextInput,
} from "./forms";
import { Panel, PanelHeader, Pill, type Tone } from "./kit";
import { LocalDateTime } from "./local-time";
import { prepErrorMessage, PrepStatusPill } from "./prep-status";
import { IconButton } from "./requirements-editor";

/**
 * The interview plan on the prep page (spec 05 Req 4, 5, 7, 8, 9, 10.4). Interviewer-only: the
 * page renders it only for plan readers (D3). Every write sends the revision the person saw; a
 * stale save shows the latest plan with a notice. AI and human content stay apart: model-written
 * questions are labelled "AI draft" until a person edits them. No score, rating or ranking.
 */

type Payload = Extract<PlanPayloadView, { planVisible: true }>;

const KIND_LABEL: Record<PlanQuestionKind, string> = {
  technical: "Technical",
  behavioural: "Behavioural",
};

const LEVEL: Record<CoverageEntry["level"], { label: string; tone: Tone }> = {
  strong: { label: "Strong evidence", tone: "green" },
  partial: { label: "Partial evidence", tone: "amber" },
  none: { label: "No evidence in the CV", tone: "grey" },
};

function originLabel(i: PlanItemView): { label: string; tone: Tone } {
  if (i.editedAt) return { label: "Edited", tone: "blue" };
  switch (i.origin) {
    case "ai":
      return { label: "AI draft", tone: "violet" };
    case "human":
      return { label: "Human", tone: "grey" };
    case "template":
      return { label: "Template", tone: "amber" };
    case "seed":
      return { label: "Seeded", tone: "grey" };
  }
}

const clip = (s: string, n = 70) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function PrepPlan({
  workspaceId,
  interviewId,
  initial,
  context,
  canEdit,
  aiEnabled,
}: {
  workspaceId: string;
  interviewId: string;
  initial: Payload;
  context: InterviewContextView;
  /** `plans.edit` on an interview that isn't cancelled. */
  canEdit: boolean;
  aiEnabled: boolean;
}) {
  const [payload, setPayload] = useState<Payload>(initial);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [source, setSource] = useState<SourceRef | null>(null);
  const path = `/workspaces/${workspaceId}/interviews/${interviewId}`;
  const { plan, items, carryOver, prepStatus } = payload;
  const busy = prepStatus.status === "queued" || prepStatus.status === "running";

  const reload = useCallback(async () => {
    const res = await api<PlanPayloadView>(`${path}/plan`);
    if (res.ok && res.data.planVisible) setPayload(res.data);
  }, [path]);

  // Poll while a run is queued or running (Req 4.7): every 3 s until ready or failed.
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void reload(), 3_000);
    return () => clearInterval(t);
  }, [busy, reload]);

  /** Run a write; a stale revision shows the current plan instead of failing silently. */
  async function write(
    key: string,
    run: () => Promise<{ ok: true } | { ok: false; error: ApiError }>,
  ): Promise<boolean> {
    setPending(key);
    setError(null);
    setNotice(null);
    const res = await run();
    setPending(null);
    if (!res.ok) {
      const current = (res.error.details as { current?: PlanPayloadView } | undefined)?.current;
      if (res.error.code === "PLAN_STALE" && current?.planVisible) {
        setPayload(current);
        setNotice(res.error.message);
      } else {
        setError(res.error.message);
      }
      return false;
    }
    await reload();
    return true;
  }

  const requirements = useMemo(
    () => new Map(context.requirements.map((r) => [r.id, r])),
    [context.requirements],
  );
  const competencies = useMemo(
    () => new Map(context.competencies.map((c) => [c.id, c])),
    [context.competencies],
  );
  const targetText = (i: { targetType: string; targetId: string }) =>
    i.targetType === "requirement"
      ? (requirements.get(i.targetId)?.text ?? "Requirement")
      : (competencies.get(i.targetId)?.name ?? "Competency");

  // A generation ran without a parsed CV (templates added by hand don't analyse the CV).
  const noCv = plan.profileId === null && plan.generatedAt !== null;
  // Seeded demo plans are written by people, so they're never labelled AI (Req 7.2).
  const seeded = plan.generation?.origin === "seed";
  const atLimit = items.length >= PLAN_QUESTION_LIMIT;

  const chipProps = {
    onOpen: (s: SourceRef) => {
      if (s.kind === "plan_item") {
        document.getElementById(`carry-${s.planItemId}`)?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
        return;
      }
      setSource(s);
    },
    requirements,
    competencies,
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Panel className="p-5 sm:p-6">
        <PanelHeader
          title="Interview plan"
          subtitle={
            plan.generatedAt ? undefined : "Questions, the CV against the role, and what to verify"
          }
          action={<PrepStatusPill status={prepStatus} />}
        />
        {plan.generatedAt ? (
          <p className="mt-1 text-[12px] text-subtle">
            {seeded ? "Seeded" : "Last generated"} <LocalDateTime iso={plan.generatedAt} />.{" "}
            {seeded ? "Every item cites its source" : "AI drafts cite their sources"}; you decide
            what to ask.
          </p>
        ) : null}
        <div className="mt-4 grid gap-3">
          {notice ? (
            <p role="status" className="rounded-2xl bg-accent-soft px-4 py-3 text-[13px]">
              {notice}
            </p>
          ) : null}
          {error ? <FormError>{error}</FormError> : null}
          {prepStatus.status === "failed" ? (
            <FormError>{prepErrorMessage(prepStatus.errorCode)}</FormError>
          ) : null}
          {busy ? (
            <p role="status" className="flex items-center gap-2 text-[13px] text-muted">
              <span className="h-2 w-2 animate-pulse-soft rounded-full bg-accent" />
              The plan is being generated. It appears here when it&apos;s ready; you can leave this
              page.
            </p>
          ) : null}
          {plan.generation?.mixOff ? (
            <p className="text-[12.5px] text-subtle">
              The technical and behavioural split is off by more than one question from what you
              chose.
            </p>
          ) : null}
          {canEdit ? (
            <PlanControls
              key={`${plan.questionCount}-${plan.mixTechnicalPct}`}
              aiEnabled={aiEnabled}
              busy={busy}
              pending={pending}
              generated={plan.generatedAt !== null}
              liveCount={items.length}
              atLimit={atLimit}
              questionCount={plan.questionCount}
              mixTechnicalPct={plan.mixTechnicalPct}
              onGenerate={(body) =>
                write(`gen-${body.mode}`, () =>
                  api(`${path}/plan/generate`, { method: "POST", body }),
                )
              }
              onTemplates={() =>
                write("templates", () =>
                  api(`${path}/plan/templates`, {
                    method: "POST",
                    body: { revision: plan.revision },
                  }),
                )
              }
            />
          ) : null}
        </div>
      </Panel>

      <Panel className="p-5 sm:p-6">
        <PanelHeader
          title="CV vs requirements"
          subtitle="How the CV covers each requirement"
          action={
            plan.coverage.length ? (
              seeded ? (
                <Pill dot={false}>Seeded</Pill>
              ) : (
                <Pill tone="violet" dot={false}>
                  AI generated
                </Pill>
              )
            ) : undefined
          }
        />
        {noCv ? (
          <p className="mt-4 rounded-2xl border border-dashed border-line p-4 text-[13px] text-subtle">
            No CV analysis. The candidate has no parsed CV, so the questions come from the
            role&apos;s requirements and rubric only.
          </p>
        ) : plan.coverage.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-line p-4 text-[13px] text-subtle">
            Not analysed yet. The plan compares the CV with each requirement and cites the CV line
            it relies on.
          </p>
        ) : (
          <CoverageList
            coverage={plan.coverage}
            requirements={context.requirements}
            chips={chipProps}
          />
        )}
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Panel className="min-w-0 p-5 sm:p-6">
          <PanelHeader title="Claims to verify" subtitle="CV statements worth probing" />
          {plan.claims.length === 0 ? (
            <p className="mt-4 text-[13px] text-subtle">{noCv ? "No CV analysis." : "None yet."}</p>
          ) : (
            <ul className="mt-4 space-y-3">
              {plan.claims.map((c) => (
                <li key={c.factId} className="rounded-2xl border border-line/70 bg-white/80 p-3.5">
                  <p className="text-[13.5px] leading-relaxed">
                    &ldquo;{c.sources[0]?.quote}&rdquo;
                  </p>
                  <p className="mt-1 text-[12.5px] text-muted">{c.reason}</p>
                  <SourceChips sources={c.sources} {...chipProps} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel className="min-w-0 p-5 sm:p-6">
          <PanelHeader title="Gaps" subtitle="Requirements the CV doesn't address" />
          {plan.gaps.length === 0 ? (
            <p className="mt-4 text-[13px] text-subtle">
              {noCv ? "No CV analysis." : plan.generatedAt ? "No gaps found." : "None yet."}
            </p>
          ) : (
            <ul className="mt-4 flex flex-wrap gap-1.5">
              {plan.gaps.map((g) => {
                const r = requirements.get(g.requirementId);
                return (
                  <li key={g.requirementId} className="max-w-full">
                    <button
                      type="button"
                      onClick={() => setSource(g.sources[0]!)}
                      className="max-w-full truncate rounded-full bg-[#fff3df] px-3 py-1.5 text-[12.5px] font-medium text-[#8a5300] hover:underline"
                    >
                      {r?.text ?? "Requirement"}
                      {r?.priority === "must" ? " · must-have" : ""}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <Panel className="p-5 sm:p-6">
        <PanelHeader
          title="Questions"
          subtitle={`${items.length} of at most ${PLAN_QUESTION_LIMIT} · must-haves first`}
        />
        {items.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-line p-6 text-center text-[13px] text-subtle">
            No questions yet.
            {canEdit
              ? aiEnabled
                ? " Generate the plan, add template questions, or write your own."
                : " Add template questions or write your own."
              : ""}
          </p>
        ) : (
          <ul className="mt-4 grid gap-2.5">
            {items.map((item, index) => (
              <QuestionRow
                key={item.id}
                item={item}
                index={index}
                count={items.length}
                canEdit={canEdit}
                pending={pending}
                targetText={targetText(item)}
                chips={chipProps}
                onPin={() =>
                  write(`pin-${item.id}`, () =>
                    api(`${path}/plan/items/${item.id}`, {
                      method: "PATCH",
                      body: { revision: plan.revision, pinned: !item.pinned },
                    }),
                  )
                }
                onDelete={() =>
                  write(`del-${item.id}`, () =>
                    api(`${path}/plan/items/${item.id}?revision=${plan.revision}`, {
                      method: "DELETE",
                    }),
                  )
                }
                onMove={(by) => {
                  const ids = items.map((i) => i.id);
                  const [moved] = ids.splice(index, 1);
                  ids.splice(index + by, 0, moved!);
                  return write(`move-${item.id}`, () =>
                    api(`${path}/plan/order`, {
                      method: "PUT",
                      body: { revision: plan.revision, itemIds: ids },
                    }),
                  );
                }}
                onSave={(body) =>
                  write(`edit-${item.id}`, () =>
                    api(`${path}/plan/items/${item.id}`, {
                      method: "PATCH",
                      body: { revision: plan.revision, ...body },
                    }),
                  )
                }
              />
            ))}
          </ul>
        )}
        {canEdit ? (
          <AddQuestion
            context={context}
            disabled={atLimit || pending !== null}
            atLimit={atLimit}
            onAdd={(body) =>
              write("add", () =>
                api(`${path}/plan/items`, {
                  method: "POST",
                  body: { revision: plan.revision, ...body },
                }),
              )
            }
          />
        ) : null}
      </Panel>

      <Panel className="p-5 sm:p-6">
        <PanelHeader title="From earlier rounds" subtitle="Questions of the last round" />
        {carryOver.length === 0 ? (
          <p className="mt-3 text-[13px] text-subtle">Nothing from earlier rounds.</p>
        ) : (
          <ul className="mt-4 space-y-2">
            {carryOver.map((c) => (
              <li
                key={c.planItemId}
                id={`carry-${c.planItemId}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line/70 bg-white/80 p-3 text-[13px]"
              >
                <span dir="auto" className="min-w-0 flex-1">
                  {c.question}
                </span>
                <Pill dot={false}>Not marked asked</Pill>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <SourceDrawer
        source={source}
        onClose={() => setSource(null)}
        cvPath={`${path}/cv`}
        requirements={requirements}
        competencies={competencies}
      />
    </div>
  );
}

/* --------------------------------------------------------------------------- controls */

function PlanControls({
  aiEnabled,
  busy,
  pending,
  generated,
  liveCount,
  atLimit,
  questionCount,
  mixTechnicalPct,
  onGenerate,
  onTemplates,
}: {
  aiEnabled: boolean;
  busy: boolean;
  pending: string | null;
  generated: boolean;
  liveCount: number;
  atLimit: boolean;
  questionCount: number;
  mixTechnicalPct: number;
  onGenerate: (body: {
    mode: "generate" | "more" | "regenerate";
    questionCount?: number;
    mixTechnicalPct?: number;
    add?: number;
  }) => Promise<boolean>;
  onTemplates: () => Promise<boolean>;
}) {
  const [count, setCount] = useState(String(questionCount));
  const [mix, setMix] = useState(String(mixTechnicalPct));
  const [add, setAdd] = useState("3");
  const [confirm, setConfirm] = useState(false);
  const locked = busy || pending !== null;
  const addMax = Math.max(0, Math.min(10, PLAN_QUESTION_LIMIT - liveCount));
  const settings = { questionCount: Number(count), mixTechnicalPct: Number(mix) };

  return (
    <div className="grid gap-3">
      {aiEnabled ? (
        <div className="grid gap-3 rounded-2xl border border-line/70 bg-white/80 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput
              label="Questions"
              type="number"
              inputMode="numeric"
              min={3}
              max={PLAN_QUESTION_LIMIT}
              value={count}
              hint="3 to 20, including the ones you keep"
              onChange={(e) => setCount(e.target.value)}
            />
            <SelectInput
              label="Technical share"
              value={mix}
              hint="The rest is behavioural"
              onChange={(e) => setMix(e.target.value)}
            >
              {Array.from({ length: 11 }, (_, i) => i * 10).map((p) => (
                <option key={p} value={p}>
                  {p} % technical
                </option>
              ))}
            </SelectInput>
          </div>
          <div className="flex flex-wrap gap-2">
            {generated ? (
              <SecondaryButton disabled={locked} onClick={() => setConfirm(true)}>
                <Icon name="bolt" className="h-4 w-4" /> Regenerate plan
              </SecondaryButton>
            ) : (
              <PrimaryButton
                disabled={locked}
                onClick={() => void onGenerate({ mode: "generate", ...settings })}
              >
                <Icon name="bolt" className="h-4 w-4" />
                {pending === "gen-generate" ? "Starting…" : "Generate plan"}
              </PrimaryButton>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2 border-t border-line/70 pt-3">
            <TextInput
              label="Questions to add"
              type="number"
              inputMode="numeric"
              min={1}
              max={Math.max(1, addMax)}
              value={add}
              disabled={atLimit}
              className="w-40"
              onChange={(e) => setAdd(e.target.value)}
            />
            <SecondaryButton
              disabled={locked || atLimit || Number(add) < 1 || Number(add) > addMax}
              title={atLimit ? "The plan has 20 questions, the most it can hold" : undefined}
              onClick={() => void onGenerate({ mode: "more", add: Number(add) })}
            >
              {pending === "gen-more" ? "Starting…" : "Generate more"}
            </SecondaryButton>
            <p className="w-full text-[12px] text-subtle">
              {atLimit
                ? "The plan has 20 questions, the most it can hold. Delete one to add more."
                : "Keeps every question you pinned, edited, wrote or deleted."}
            </p>
          </div>
        </div>
      ) : (
        <p className="rounded-2xl border border-dashed border-line px-4 py-3 text-[12.5px] text-subtle">
          AI is not configured, so plans aren&apos;t generated. Write questions by hand or add
          template questions.
        </p>
      )}
      <div>
        <SecondaryButton
          disabled={pending !== null || atLimit}
          title={atLimit ? "The plan has 20 questions, the most it can hold" : undefined}
          onClick={() => void onTemplates()}
        >
          <Icon name="layers" className="h-4 w-4" />
          {pending === "templates" ? "Adding…" : "Add template questions"}
        </SecondaryButton>
        <p className="mt-1.5 text-[12px] text-subtle">
          One per uncovered must-have and per CV claim, in fixed wording.
        </p>
      </div>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title="Regenerate the plan?"
        description="AI questions nobody pinned or edited are replaced. Pinned, edited, your own and template questions stay."
        footer={
          <>
            <SecondaryButton onClick={() => setConfirm(false)}>Cancel</SecondaryButton>
            <PrimaryButton
              disabled={locked}
              onClick={async () => {
                setConfirm(false);
                await onGenerate({ mode: "regenerate", ...settings });
              }}
            >
              Regenerate
            </PrimaryButton>
          </>
        }
      >
        <p className="text-[13px] text-muted">
          The new plan uses {settings.questionCount} questions with {settings.mixTechnicalPct} %
          technical.
        </p>
      </Dialog>
    </div>
  );
}

/* ---------------------------------------------------------------------------- coverage */

type ChipContext = {
  onOpen: (s: SourceRef) => void;
  requirements: Map<string, InterviewContextView["requirements"][number]>;
  competencies: Map<string, InterviewContextView["competencies"][number]>;
};

export function CoverageList({
  coverage,
  requirements,
  chips,
}: {
  coverage: CoverageEntry[];
  requirements: { id: string; text: string; priority: "must" | "nice" }[];
  chips?: ChipContext;
}) {
  const byId = new Map(coverage.map((c) => [c.requirementId, c]));
  return (
    <ul className="mt-4 divide-y divide-line/70">
      {requirements.map((r) => {
        const c = byId.get(r.id);
        const level = c ? LEVEL[c.level] : null;
        return (
          <li key={r.id} className="grid gap-1.5 py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 flex-1 text-[13.5px] font-medium">
                {r.text}
                <span className="ml-2 text-[12px] font-normal text-subtle">
                  {r.priority === "must" ? "Must-have" : "Nice-to-have"}
                </span>
              </p>
              {level ? (
                <Pill tone={level.tone}>{level.label}</Pill>
              ) : (
                <Pill dot={false}>Not analysed</Pill>
              )}
            </div>
            {c && c.level !== "none" ? <p className="text-[12.5px] text-muted">{c.note}</p> : null}
            {c ? (
              chips ? (
                <SourceChips sources={c.sources.filter((s) => s.kind === "cv")} {...chips} />
              ) : (
                <QuoteList sources={c.sources} />
              )
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** CV quotes shown inline (the candidate profile, where the CV panel is next to it). */
function QuoteList({ sources }: { sources: SourceRef[] }) {
  const quotes = sources.flatMap((s) => (s.kind === "cv" ? [s.quote] : []));
  if (quotes.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5 text-[12px]">
      {quotes.map((q) => (
        <span
          key={q}
          title={q}
          className="max-w-full truncate rounded-full border border-line bg-white/80 px-2.5 py-0.5 text-muted"
        >
          CV: &ldquo;{clip(q)}&rdquo;
        </span>
      ))}
    </div>
  );
}

function chipLabel(s: SourceRef, ctx: ChipContext): string {
  switch (s.kind) {
    case "cv":
      return `CV: “${clip(s.quote, 48)}”`;
    case "requirement":
      return `Requirement: ${clip(ctx.requirements.get(s.requirementId)?.text ?? "", 40)}`;
    case "competency": {
      const c = ctx.competencies.get(s.competencyId);
      return `Rubric: ${c?.name ?? ""}${s.anchorLevel ? ` (${ANCHOR_LABELS[s.anchorLevel]})` : ""}`;
    }
    case "plan_item":
      return "Earlier round";
    case "previous_report":
      return "Earlier report";
  }
}

function SourceChips({ sources, ...ctx }: { sources: SourceRef[] } & ChipContext) {
  if (sources.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {sources.map((s, i) => (
        <button
          key={`${s.kind}-${i}`}
          type="button"
          onClick={() => ctx.onOpen(s)}
          className="max-w-full truncate rounded-full border border-line bg-white px-2.5 py-1 text-[12px] text-muted transition-colors hover:border-line-strong hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {chipLabel(s, ctx)}
        </button>
      ))}
    </div>
  );
}

/* --------------------------------------------------------------------------- questions */

type EditBody = {
  question?: string;
  why?: string;
  kind?: PlanQuestionKind;
  keyPoints?: KeyPoint[];
};

function QuestionRow({
  item,
  index,
  count,
  canEdit,
  pending,
  targetText,
  chips,
  onPin,
  onDelete,
  onMove,
  onSave,
}: {
  item: PlanItemView;
  index: number;
  count: number;
  canEdit: boolean;
  pending: string | null;
  targetText: string;
  chips: ChipContext;
  onPin: () => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onMove: (by: -1 | 1) => Promise<boolean>;
  onSave: (body: EditBody) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const label = originLabel(item);
  const locked = pending !== null;
  return (
    <li className="rounded-[20px] border border-line/70 bg-white/85 p-4">
      {editing ? (
        <EditQuestion
          item={item}
          locked={locked}
          onCancel={() => setEditing(false)}
          onSave={async (body) => {
            if (await onSave(body)) setEditing(false);
          }}
        />
      ) : (
        <>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p dir="auto" className="text-[15px] leading-snug">
                {item.question}
              </p>
              {item.why ? <p className="mt-1 text-[12.5px] text-muted">{item.why}</p> : null}
            </div>
            {canEdit ? (
              <div className="flex shrink-0 items-center">
                <IconButton
                  icon="chevronDown"
                  label="Move up"
                  className="rotate-180"
                  disabled={index === 0 || locked}
                  onClick={() => void onMove(-1)}
                />
                <IconButton
                  icon="chevronDown"
                  label="Move down"
                  disabled={index === count - 1 || locked}
                  onClick={() => void onMove(1)}
                />
              </div>
            ) : null}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <Pill tone={label.tone} dot={false}>
              {label.label}
            </Pill>
            <Pill dot={false}>{KIND_LABEL[item.kind]}</Pill>
            <span className="max-w-full truncate text-[12px] text-subtle">
              {item.targetType === "requirement" ? "Requirement" : "Competency"}: {targetText}
            </span>
            {item.pinned ? (
              <Pill tone="blue" dot={false}>
                Pinned
              </Pill>
            ) : null}
          </div>
          <SourceChips sources={item.sources} {...chips} />
          <details className="group mt-3 rounded-2xl bg-surface/60 px-3.5 py-2.5 text-[12.5px]">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
              What a good answer includes
              <Icon
                name="chevronDown"
                className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
              />
            </summary>
            {item.keyPoints.length ? (
              <ul className="mt-2 space-y-1.5 text-muted">
                {item.keyPoints.map((k) => (
                  <li key={k.text} className="flex gap-2">
                    <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-subtle" />
                    <span className="min-w-0">{k.text}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-subtle">Key points unavailable.</p>
            )}
            <p className="mt-2 text-[11.5px] text-subtle">
              A reminder of what matters, not a score.
            </p>
          </details>
          {canEdit ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <SecondaryButton
                className="h-9 text-[12.5px]"
                disabled={locked}
                onClick={() => setEditing(true)}
              >
                Edit
              </SecondaryButton>
              <SecondaryButton
                className="h-9 text-[12.5px]"
                disabled={locked}
                aria-pressed={item.pinned}
                onClick={() => void onPin()}
              >
                {item.pinned ? "Unpin" : "Pin"}
              </SecondaryButton>
              <SecondaryButton
                className="h-9 text-[12.5px] text-danger"
                disabled={locked}
                onClick={() => void onDelete()}
              >
                Delete
              </SecondaryButton>
            </div>
          ) : null}
        </>
      )}
    </li>
  );
}

function EditQuestion({
  item,
  locked,
  onCancel,
  onSave,
}: {
  item: PlanItemView;
  locked: boolean;
  onCancel: () => void;
  onSave: (body: EditBody) => Promise<void>;
}) {
  const [question, setQuestion] = useState(item.question);
  const [why, setWhy] = useState(item.why);
  const [kind, setKind] = useState<PlanQuestionKind>(item.kind);
  const [points, setPoints] = useState(item.keyPoints.map((k) => k.text));
  // A person's key points cite the question's own target (the API checks it).
  const target: SourceRef =
    item.targetType === "requirement"
      ? { kind: "requirement", requirementId: item.targetId }
      : { kind: "competency", competencyId: item.targetId };

  function body(): EditBody {
    const out: EditBody = {};
    if (question.trim() !== item.question) out.question = question.trim();
    if (why.trim() !== item.why) out.why = why.trim();
    if (kind !== item.kind) out.kind = kind;
    const texts = points.map((p) => p.trim()).filter(Boolean);
    if (JSON.stringify(texts) !== JSON.stringify(item.keyPoints.map((k) => k.text))) {
      out.keyPoints = texts.map((text) => ({
        text,
        sources: item.keyPoints.find((k) => k.text === text)?.sources ?? [target],
      }));
    }
    return out;
  }
  const changes = body();

  return (
    <div className="grid gap-3">
      <TextArea
        label="Question"
        hint="At most 30 words."
        rows={2}
        maxLength={400}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
      />
      <TextInput
        label="Why ask it"
        hint="At most 20 words."
        maxLength={300}
        value={why}
        onChange={(e) => setWhy(e.target.value)}
      />
      <SelectInput
        label="Kind"
        value={kind}
        onChange={(e) => setKind(e.target.value as PlanQuestionKind)}
      >
        <option value="technical">Technical</option>
        <option value="behavioural">Behavioural</option>
      </SelectInput>
      <fieldset className="grid gap-2">
        <legend className="text-[12.5px] font-medium">What a good answer includes</legend>
        {points.map((p, i) => (
          <div key={i} className="flex items-center gap-2">
            <label className="min-w-0 flex-1">
              <span className="sr-only">Key point {i + 1}</span>
              <input
                value={p}
                maxLength={160}
                onChange={(e) => setPoints((l) => l.map((x, j) => (j === i ? e.target.value : x)))}
                className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[16px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/25 sm:text-[13px]"
              />
            </label>
            <IconButton
              icon="close"
              label="Remove key point"
              onClick={() => setPoints((l) => l.filter((_, j) => j !== i))}
            />
          </div>
        ))}
        {points.length < 4 ? (
          <button
            type="button"
            onClick={() => setPoints((l) => [...l, ""])}
            className="w-fit text-[12.5px] font-medium text-accent-strong hover:underline"
          >
            Add a key point
          </button>
        ) : null}
        <p className="text-[12px] text-subtle">Up to 4, each at most 25 words.</p>
      </fieldset>
      <div className="flex justify-end gap-2">
        <SecondaryButton onClick={onCancel}>Cancel</SecondaryButton>
        <PrimaryButton
          disabled={locked || Object.keys(changes).length === 0 || !question.trim()}
          onClick={() => void onSave(changes)}
        >
          Save
        </PrimaryButton>
      </div>
    </div>
  );
}

function AddQuestion({
  context,
  disabled,
  atLimit,
  onAdd,
}: {
  context: InterviewContextView;
  disabled: boolean;
  atLimit: boolean;
  onAdd: (body: {
    question: string;
    kind: PlanQuestionKind;
    targetType: "requirement" | "competency";
    targetId: string;
  }) => Promise<boolean>;
}) {
  const targets = [
    ...context.requirements.map((r) => ({
      value: `requirement:${r.id}`,
      label: `Requirement: ${r.text}`,
    })),
    ...context.competencies.map((c) => ({
      value: `competency:${c.id}`,
      label: `Rubric: ${c.name}`,
    })),
  ];
  const [question, setQuestion] = useState("");
  const [kind, setKind] = useState<PlanQuestionKind>("technical");
  const [target, setTarget] = useState(targets[0]?.value ?? "");
  if (targets.length === 0) return null;
  return (
    <div className="mt-4 grid gap-3 rounded-2xl border border-dashed border-line p-4">
      <p className="text-[13px] font-medium">Add your own question</p>
      <TextArea
        label="Question"
        hint={atLimit ? "The plan has 20 questions, the most it can hold." : "At most 30 words."}
        rows={2}
        maxLength={400}
        value={question}
        disabled={atLimit}
        onChange={(e) => setQuestion(e.target.value)}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectInput label="About" value={target} onChange={(e) => setTarget(e.target.value)}>
          {targets.map((t) => (
            <option key={t.value} value={t.value}>
              {clip(t.label, 60)}
            </option>
          ))}
        </SelectInput>
        <SelectInput
          label="Kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as PlanQuestionKind)}
        >
          <option value="technical">Technical</option>
          <option value="behavioural">Behavioural</option>
        </SelectInput>
      </div>
      <div className="flex justify-end">
        <PrimaryButton
          disabled={disabled || !question.trim()}
          onClick={async () => {
            const [targetType, targetId] = target.split(":") as [
              "requirement" | "competency",
              string,
            ];
            if (await onAdd({ question: question.trim(), kind, targetType, targetId }))
              setQuestion("");
          }}
        >
          <Icon name="plus" className="h-4 w-4" /> Add question
        </PrimaryButton>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------------- source drawer */

type CvState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ready"; cv: InterviewCvView }
  | { state: "error"; message: string };

/**
 * Where a plan item comes from (Req 5.4, 15): the CV text at the cited span, or the requirement
 * or rubric anchor, from the interview's own payload. No link to the Candidates or Roles screens.
 */
function SourceDrawer({
  source,
  onClose,
  cvPath,
  requirements,
  competencies,
}: {
  source: SourceRef | null;
  onClose: () => void;
  cvPath: string;
  requirements: ChipContext["requirements"];
  competencies: ChipContext["competencies"];
}) {
  const [mounted, setMounted] = useState(false);
  const [cv, setCv] = useState<CvState>({ state: "idle" });
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!source) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [source, onClose]);
  useEffect(() => {
    if (source?.kind !== "cv" || cv.state !== "idle") return;
    setCv({ state: "loading" });
    void api<InterviewCvView>(cvPath).then((res) =>
      setCv(
        res.ok
          ? { state: "ready", cv: res.data }
          : {
              state: "error",
              message: res.error.code === "NO_PROFILE" ? "No CV analysis." : res.error.message,
            },
      ),
    );
  }, [source, cv.state, cvPath]);

  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {source ? (
        <>
          <motion.div
            key="scrim"
            className="fixed inset-0 z-50 bg-ink/15 backdrop-blur-[2px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            key="drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Source"
            data-lenis-prevent
            className="fixed inset-y-3 right-3 z-50 flex w-[min(480px,calc(100vw-24px))] flex-col overflow-hidden rounded-[26px] border border-white bg-white"
            initial={{ x: "105%" }}
            animate={{ x: 0 }}
            exit={{ x: "105%" }}
            transition={{ duration: 0.4, ease: EASE_OUT }}
          >
            <div className="flex items-start justify-between gap-4 px-6 pt-6">
              <h2 className="text-[19px] font-medium tracking-[-0.02em]">
                {source.kind === "cv"
                  ? "From the CV"
                  : source.kind === "requirement"
                    ? "Requirement"
                    : source.kind === "competency"
                      ? "Rubric"
                      : "Source"}
              </h2>
              <button
                type="button"
                onClick={onClose}
                autoFocus
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line text-muted hover:text-ink"
              >
                <Icon name="close" className="h-4 w-4" />
                <span className="sr-only">Close</span>
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 text-[13.5px]">
              {source.kind === "cv" ? (
                <CvText state={cv} source={source} />
              ) : source.kind === "requirement" ? (
                (() => {
                  const r = requirements.get(source.requirementId);
                  return r ? (
                    <>
                      <p className="leading-relaxed">{r.text}</p>
                      <p className="mt-2 text-[12.5px] text-subtle">
                        {r.priority === "must" ? "Must-have" : "Nice-to-have"}
                      </p>
                    </>
                  ) : (
                    <p className="text-subtle">This requirement is no longer on the role.</p>
                  );
                })()
              ) : source.kind === "competency" ? (
                (() => {
                  const c = competencies.get(source.competencyId);
                  if (!c) return <p className="text-subtle">Not in this rubric version.</p>;
                  return (
                    <>
                      <p className="font-medium">{c.name}</p>
                      {c.description ? <p className="mt-1 text-muted">{c.description}</p> : null}
                      <dl className="mt-4 grid gap-2">
                        {(Object.keys(ANCHOR_LABELS) as (keyof typeof ANCHOR_LABELS)[]).map((l) => (
                          <div
                            key={l}
                            className={cx(
                              "rounded-2xl border p-3",
                              source.anchorLevel === l ? "border-ink bg-surface" : "border-line/70",
                            )}
                          >
                            <dt className="text-[12px] font-medium">
                              {ANCHOR_LABELS[l]}
                              {source.anchorLevel === l ? " · cited" : ""}
                            </dt>
                            <dd className="mt-1 text-[12.5px] text-muted">{c.anchors[l]}</dd>
                          </div>
                        ))}
                      </dl>
                    </>
                  );
                })()
              ) : (
                <p className="text-subtle">Earlier reports appear here once reports exist.</p>
              )}
            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

function CvText({ state, source }: { state: CvState; source: Extract<SourceRef, { kind: "cv" }> }) {
  const [mark, setMark] = useState<HTMLElement | null>(null);
  useEffect(() => {
    mark?.scrollIntoView({ block: "center" });
  }, [mark]);
  if (state.state === "loading" || state.state === "idle")
    return <p className="text-subtle">Loading…</p>;
  if (state.state === "error") return <p className="text-subtle">{state.message}</p>;
  const text = state.cv.text;
  const span =
    source.charStart !== undefined && source.charEnd !== undefined
      ? { start: source.charStart, end: source.charEnd }
      : (() => {
          const at = text.indexOf(source.quote);
          return at >= 0 ? { start: at, end: at + source.quote.length } : null;
        })();
  return (
    <>
      <p className="mb-3 rounded-2xl bg-accent-soft/70 p-3 text-[12.5px]">
        &ldquo;{source.quote}&rdquo;
      </p>
      <pre className="font-sans text-[12.5px] leading-relaxed whitespace-pre-wrap text-muted">
        {span ? (
          <>
            {text.slice(0, span.start)}
            <mark ref={setMark} className="rounded bg-[#fff3df] px-0.5 text-ink">
              {text.slice(span.start, span.end)}
            </mark>
            {text.slice(span.end)}
          </>
        ) : (
          text
        )}
      </pre>
    </>
  );
}

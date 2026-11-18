"use client";

import { CEFR_LEVELS, POLICY_LIMITS } from "@ii/validation";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/api-client";
import type { RolePolicyView, WorkspacePolicyView } from "@/server/services/policies";
import { Alert, Button, cx } from "../ui";
import { Panel, PanelHeader } from "./kit";

/**
 * Assessment policy (spec 03 Req 1, D5, D6): what the agents and the score follow. Every save is
 * a new version; scores and reports already made keep the version they used.
 */

type Criterion = { id: string; text: string };
type Language = { id: string; language: string; level: (typeof CEFR_LEVELS)[number] };

const inputClass =
  "block w-full rounded-xl border border-line bg-surface-raised px-3.5 text-sm text-ink transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-70";

function CriteriaList({
  id,
  label,
  hint,
  items,
  max,
  placeholder,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  items: Criterion[];
  max: number;
  placeholder: string;
  disabled: boolean;
  onChange: (next: Criterion[]) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-ink">{label}</legend>
      <p className="text-xs text-subtle">{hint}</p>
      {items.length === 0 ? <p className="text-[13px] text-subtle">None yet.</p> : null}
      <ul className="space-y-2">
        {items.map((c, i) => (
          <li key={c.id} className="flex items-center gap-2">
            <input
              aria-label={`${label} ${i + 1}`}
              className={cx(inputClass, "h-10")}
              value={c.text}
              maxLength={POLICY_LIMITS.criterionChars}
              disabled={disabled}
              onChange={(e) =>
                onChange(items.map((x) => (x.id === c.id ? { ...x, text: e.target.value } : x)))
              }
            />
            {!disabled ? (
              <button
                type="button"
                onClick={() => onChange(items.filter((x) => x.id !== c.id))}
                className="h-9 shrink-0 rounded-full px-3 text-[12.5px] text-subtle hover:bg-surface hover:text-ink"
                aria-label={`Remove ${label.toLowerCase()} ${i + 1}`}
              >
                Remove
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {!disabled && items.length < max ? (
        <button
          type="button"
          id={id}
          onClick={() => onChange([...items, { id: crypto.randomUUID(), text: "" }])}
          className="text-[13px] font-medium text-ink underline-offset-2 hover:underline"
        >
          + Add {placeholder}
        </button>
      ) : null}
    </fieldset>
  );
}

function LanguagesList({
  items,
  disabled,
  onChange,
}: {
  items: Language[];
  disabled: boolean;
  onChange: (next: Language[]) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-ink">Required languages</legend>
      <p className="text-xs text-subtle">
        Assessed only for roles that require them, against the level you set (CEFR), from what the
        candidate says. Accent and fluency beyond that level never count.
      </p>
      {items.length === 0 ? <p className="text-[13px] text-subtle">None required.</p> : null}
      <ul className="space-y-2">
        {items.map((l, i) => (
          <li key={l.id} className="flex items-center gap-2">
            <input
              aria-label={`Language ${i + 1}`}
              className={cx(inputClass, "h-10")}
              value={l.language}
              maxLength={40}
              placeholder="English"
              disabled={disabled}
              onChange={(e) =>
                onChange(items.map((x) => (x.id === l.id ? { ...x, language: e.target.value } : x)))
              }
            />
            <select
              aria-label={`Level for language ${i + 1}`}
              className={cx(inputClass, "h-10 w-24 shrink-0")}
              value={l.level}
              disabled={disabled}
              onChange={(e) =>
                onChange(
                  items.map((x) =>
                    x.id === l.id ? { ...x, level: e.target.value as Language["level"] } : x,
                  ),
                )
              }
            >
              {CEFR_LEVELS.map((lv) => (
                <option key={lv}>{lv}</option>
              ))}
            </select>
            {!disabled ? (
              <button
                type="button"
                onClick={() => onChange(items.filter((x) => x.id !== l.id))}
                className="h-9 shrink-0 rounded-full px-3 text-[12.5px] text-subtle hover:bg-surface hover:text-ink"
                aria-label={`Remove language ${i + 1}`}
              >
                Remove
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {!disabled && items.length < POLICY_LIMITS.languages ? (
        <button
          type="button"
          onClick={() =>
            onChange([...items, { id: crypto.randomUUID(), language: "", level: "B2" }])
          }
          className="text-[13px] font-medium text-ink underline-offset-2 hover:underline"
        >
          + Add language
        </button>
      ) : null}
    </fieldset>
  );
}

function History({
  items,
}: {
  items: { version: number; createdAt: string; createdBy: string | null }[];
}) {
  if (!items.length)
    return <p className="text-[13px] text-subtle">Not saved yet: defaults apply.</p>;
  return (
    <ol className="space-y-1.5 text-[13px]">
      {items.map((h) => (
        <li key={h.version} className="flex justify-between gap-3">
          <span>Version {h.version}</span>
          <span className="text-subtle">
            {new Date(h.createdAt).toLocaleDateString(undefined, {
              day: "numeric",
              month: "short",
            })}
            {h.createdBy ? ` · ${h.createdBy}` : ""}
          </span>
        </li>
      ))}
    </ol>
  );
}

const clean = (xs: Criterion[]) =>
  xs.map((x) => ({ ...x, text: x.text.trim() })).filter((x) => x.text.length > 0);
const cleanLangs = (xs: Language[]) =>
  xs.map((x) => ({ ...x, language: x.language.trim() })).filter((x) => x.language.length > 0);

function useSave<T>() {
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  async function save(path: string, body: unknown): Promise<T | null> {
    setPending(true);
    setStatus(null);
    const res = await api<{ policy: T }>(path, { method: "PUT", body });
    setPending(false);
    if (!res.ok) {
      setStatus({ tone: "danger", text: res.error.message });
      return null;
    }
    setStatus({ tone: "success", text: "Saved as a new version." });
    return res.data.policy;
  }
  return { pending, status, save };
}

/* -------------------------------------------------------------------- workspace settings */

export function WorkspacePolicyForm({
  workspaceId,
  initial,
}: {
  workspaceId: string;
  initial: WorkspacePolicyView;
}) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [threshold, setThreshold] = useState(Math.round(initial.coverageThreshold * 100));
  const [knockOuts, setKnockOuts] = useState<Criterion[]>(initial.knockOuts);
  const [rules, setRules] = useState<Criterion[]>(initial.rules);
  const [languages, setLanguages] = useState<Language[]>(initial.languages);
  const [recruiters, setRecruiters] = useState(initial.recruitersCanEdit);
  const { pending, status, save } = useSave<WorkspacePolicyView>();
  const disabled = !view.canEdit;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const next = await save(`/workspaces/${workspaceId}/policy`, {
      coverageThreshold: threshold / 100,
      knockOuts: clean(knockOuts),
      languages: cleanLangs(languages),
      rules: clean(rules),
      recruitersCanEdit: recruiters,
      baseVersion: view.version,
    });
    if (next) {
      setView(next);
      setKnockOuts(next.knockOuts);
      setRules(next.rules);
      setLanguages(next.languages);
      router.refresh();
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
      <Panel className="space-y-7 p-5 sm:p-6">
        <PanelHeader
          title="Assessment policy"
          subtitle="Applies to every role; a role can add its own weights, must-haves and criteria."
        />
        {disabled ? (
          <Alert tone="warning">
            Only owners{view.recruitersCanEdit ? " and recruiters" : ""} can change the policy.
          </Alert>
        ) : null}
        <div className="space-y-2">
          <label htmlFor="policy-threshold" className="block text-sm font-medium text-ink">
            Coverage needed for a score: {threshold}%
          </label>
          <input
            id="policy-threshold"
            type="range"
            min={10}
            max={100}
            step={5}
            value={threshold}
            disabled={disabled}
            onChange={(e) => setThreshold(Number(e.target.value))}
            className="w-full accent-[var(--color-ink)]"
          />
          <p className="text-xs text-subtle">
            Below this share of the weighted competencies assessed, the score shows “Insufficient
            evidence” instead of a number.
          </p>
        </div>
        <CriteriaList
          id="policy-knockouts"
          label="Knock-out criteria"
          hint="Shown as a flag beside the score when a person confirms one isn't met. They never change the score and never reject anyone."
          items={knockOuts}
          max={POLICY_LIMITS.knockOuts}
          placeholder="knock-out criterion"
          disabled={disabled}
          onChange={setKnockOuts}
        />
        <LanguagesList items={languages} disabled={disabled} onChange={setLanguages} />
        <CriteriaList
          id="policy-rules"
          label="Assessment rules"
          hint="Plain-language rules the planner, the copilot and the report writer follow, checked by the critic. For example: Ask about on-call experience for SRE roles."
          items={rules}
          max={POLICY_LIMITS.rules}
          placeholder="rule"
          disabled={disabled}
          onChange={setRules}
        />
        {view.canChangeRecruiterSwitch ? (
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={recruiters}
              onChange={(e) => setRecruiters(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[var(--color-ink)]"
            />
            <span>
              <span className="font-medium text-ink">Recruiters can edit assessment policy</span>
              <span className="block text-xs text-subtle">Owners can always edit it.</span>
            </span>
          </label>
        ) : null}
        {status ? <Alert tone={status.tone}>{status.text}</Alert> : null}
        {!disabled ? (
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save policy"}
          </Button>
        ) : null}
      </Panel>
      <Panel className="space-y-3 self-start p-5">
        <PanelHeader title="Versions" />
        <History items={view.history} />
      </Panel>
    </form>
  );
}

/* --------------------------------------------------------------------------- role policy */

export function RolePolicyForm({
  workspaceId,
  initial,
}: {
  workspaceId: string;
  initial: RolePolicyView;
}) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [weights, setWeights] = useState<Record<string, number>>(initial.effective.weights);
  const [mustHaves, setMustHaves] = useState<string[]>(initial.effective.mustHaves);
  const [knockOuts, setKnockOuts] = useState<Criterion[]>(initial.policy.knockOuts);
  const [rules, setRules] = useState<Criterion[]>(initial.policy.rules);
  const [languages, setLanguages] = useState<Language[]>(initial.policy.languages);
  const { pending, status, save } = useSave<RolePolicyView>();
  const disabled = !view.canEdit;
  const total = view.competencies.reduce((a, c) => a + (weights[c.id] ?? c.defaultWeight), 0);
  const defaultMust = view.requirements.filter((r) => r.priority === "must").map((r) => r.id);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const sameAsDefault =
      mustHaves.length === defaultMust.length && mustHaves.every((id) => defaultMust.includes(id));
    const next = await save(`/workspaces/${workspaceId}/roles/${view.role.id}/policy`, {
      weights: Object.fromEntries(
        view.competencies
          .filter((c) => (weights[c.id] ?? c.defaultWeight) !== c.defaultWeight)
          .map((c) => [c.id, weights[c.id]!]),
      ),
      mustHaves: sameAsDefault ? null : mustHaves,
      knockOuts: clean(knockOuts),
      languages: cleanLangs(languages),
      rules: clean(rules),
      baseVersion: view.policy.version,
    });
    if (next) {
      setView(next);
      setWeights(next.effective.weights);
      setMustHaves(next.effective.mustHaves);
      router.refresh();
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="grid gap-4">
        <Panel className="space-y-4 p-5 sm:p-6">
          <PanelHeader
            title="Competency weights"
            subtitle={
              view.rubric
                ? `Rubric version ${view.rubric.version}${view.rubric.status === "draft" ? " (draft)" : ""}. Weights decide how much each rating counts in the score.`
                : "This role has no rubric yet."
            }
          />
          <ul className="space-y-3">
            {view.competencies.map((c) => {
              const w = weights[c.id] ?? c.defaultWeight;
              return (
                <li key={c.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                  <label htmlFor={`w-${c.id}`} className="min-w-0 truncate text-[13.5px] text-ink">
                    {c.name}
                  </label>
                  <span className="flex items-center gap-2">
                    <input
                      id={`w-${c.id}`}
                      type="number"
                      min={1}
                      max={10}
                      value={w}
                      disabled={disabled}
                      onChange={(e) =>
                        setWeights((p) => ({
                          ...p,
                          [c.id]: Math.max(1, Math.min(10, Number(e.target.value) || 1)),
                        }))
                      }
                      className={cx(inputClass, "h-9 w-20 text-center tabular-nums")}
                    />
                    <span className="w-12 text-right text-[12px] text-subtle tabular-nums">
                      {total ? Math.round((w / total) * 100) : 0}%
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
          {view.effective.languages.length ? (
            <p className="text-xs text-subtle">
              Required languages count as competencies with weight 1.
            </p>
          ) : null}
        </Panel>
        <Panel className="space-y-4 p-5 sm:p-6">
          <PanelHeader
            title="Must-haves"
            subtitle="Checked for every candidate (met, not met, unknown), with evidence. By default, the requirements marked must-have."
          />
          <ul className="space-y-2">
            {view.requirements.map((r) => (
              <li key={r.id}>
                <label className="flex items-start gap-3 text-[13.5px]">
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={mustHaves.includes(r.id)}
                    onChange={(e) =>
                      setMustHaves((p) =>
                        e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id),
                      )
                    }
                    className="mt-0.5 h-4 w-4 accent-[var(--color-ink)]"
                  />
                  <span>{r.text}</span>
                </label>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel className="space-y-7 p-5 sm:p-6">
          <PanelHeader
            title="Role criteria"
            subtitle="Added to the workspace policy's knock-outs, languages and rules for this role."
          />
          <CriteriaList
            id="role-knockouts"
            label="Knock-out criteria"
            hint="Shown as flags only; they never change the score or reject anyone."
            items={knockOuts}
            max={POLICY_LIMITS.knockOuts}
            placeholder="knock-out criterion"
            disabled={disabled}
            onChange={setKnockOuts}
          />
          <LanguagesList items={languages} disabled={disabled} onChange={setLanguages} />
          <CriteriaList
            id="role-rules"
            label="Assessment rules"
            hint="Plain-language rules for this role."
            items={rules}
            max={POLICY_LIMITS.rules}
            placeholder="rule"
            disabled={disabled}
            onChange={setRules}
          />
          {status ? <Alert tone={status.tone}>{status.text}</Alert> : null}
          {!disabled ? (
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save role policy"}
            </Button>
          ) : (
            <p className="text-[13px] text-subtle">
              Only people who can edit the policy can change it.
            </p>
          )}
        </Panel>
      </div>
      <div className="grid content-start gap-4">
        <Panel className="space-y-3 p-5">
          <PanelHeader title="From the workspace" />
          <dl className="space-y-2 text-[13px]">
            <div className="flex justify-between">
              <dt className="text-subtle">Coverage needed</dt>
              <dd>{Math.round(view.effective.coverageThreshold * 100)}%</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-subtle">Knock-outs</dt>
              <dd>{view.workspace.knockOuts.length}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-subtle">Languages</dt>
              <dd>{view.workspace.languages.length}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-subtle">Rules</dt>
              <dd>{view.workspace.rules.length}</dd>
            </div>
          </dl>
        </Panel>
        <Panel className="space-y-3 p-5">
          <PanelHeader title="Versions" subtitle={`Policy in force: ${view.effective.version}`} />
          <History items={view.history} />
        </Panel>
      </div>
    </form>
  );
}

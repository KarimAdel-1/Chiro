"use client";

import { PersonaCard } from "@ii/ui/live";
import type { PersonaView, WeakSpot } from "@ii/validation";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api } from "@/lib/api-client";
import { Panel, PanelHeader, Pill } from "../app/kit";
import { cx } from "../ui";

export type PracticeRoleOption = {
  id: string;
  title: string;
  personas: PersonaView[];
  requirements: { id: string; text: string }[];
};

const SPOTS = [
  {
    kind: "vague_answer",
    label: "A vague answer",
    hint: "Gives no concrete example until you ask for one.",
  },
  {
    kind: "cv_contradiction",
    label: "Contradicts the CV",
    hint: "States a detail that differs from their CV.",
  },
  {
    kind: "self_contradiction",
    label: "Contradicts an earlier answer",
    hint: "Says something that differs from what they said before.",
  },
  {
    kind: "unknown_requirement",
    label: "Doesn't know a must-have",
    hint: "Has little real experience with one requirement.",
  },
] as const;

/** Setup: role, persona, weak spots, then start (spec 06 Req 30.1–30.3). */
export function PracticeSetup({
  workspaceId,
  slug,
  roles,
  available,
}: {
  workspaceId: string;
  slug: string;
  roles: PracticeRoleOption[];
  available: boolean;
}) {
  const router = useRouter();
  const [roleId, setRoleId] = useState(roles[0]?.id ?? "");
  const role = useMemo(() => roles.find((r) => r.id === roleId), [roles, roleId]);
  const [personaId, setPersonaId] = useState(role?.personas[0]?.id ?? "");
  const [spots, setSpots] = useState<Set<string>>(new Set(["cv_contradiction"]));
  const [requirementId, setRequirementId] = useState(role?.requirements[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  const pickRole = (id: string) => {
    setRoleId(id);
    const r = roles.find((x) => x.id === id);
    setPersonaId(r?.personas[0]?.id ?? "");
    setRequirementId(r?.requirements[0]?.id ?? "");
  };
  const persona = role?.personas.find((p) => p.id === personaId);

  async function start() {
    if (!role || !persona) return;
    setBusy(true);
    setError(null);
    const weakSpots: WeakSpot[] = [...spots].flatMap((k): WeakSpot[] =>
      k === "unknown_requirement"
        ? requirementId
          ? [{ kind: "unknown_requirement", requirementId }]
          : []
        : [{ kind: k as Exclude<WeakSpot["kind"], "unknown_requirement"> }],
    );
    const res = await api<{ session: { id: string } }>(
      `/workspaces/${workspaceId}/practice-sessions`,
      {
        method: "POST",
        body: { roleId: role.id, personaId: persona.id, weakSpots },
      },
    );
    if (res.ok) {
      router.push(`/app/${slug}/interviews/practice/${res.data.session.id}`);
      return;
    }
    setError(res.error.message);
    setBusy(false);
  }

  async function generate() {
    if (!role) return;
    setGenerating(true);
    setError(null);
    const res = await api(`/workspaces/${workspaceId}/practice/personas`, {
      method: "POST",
      body: { roleId: role.id, seniority: "mid" },
    });
    setGenerating(false);
    setError(
      res.ok
        ? "A new simulated candidate is being written. Refresh this page in a minute."
        : res.error.message,
    );
  }

  if (!available)
    return (
      <Panel className="p-6">
        <PanelHeader
          title="Practice interviews need AI"
          subtitle="AI isn't configured for this workspace yet."
        />
      </Panel>
    );
  if (roles.length === 0)
    return (
      <Panel className="p-6">
        <PanelHeader
          title="No roles to practise for"
          subtitle="You can practise for roles you can see. Interviewers practise for the roles of their interviews."
        />
      </Panel>
    );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      <Panel className="p-5 sm:p-6">
        <PanelHeader
          title="Set up the practice"
          subtitle="15 minutes, spoken or typed. The candidate answers like a real person."
        />
        <label className="mt-5 block text-[12.5px] font-medium text-ink" htmlFor="practice-role">
          Role
        </label>
        <select
          id="practice-role"
          value={roleId}
          onChange={(e) => pickRole(e.target.value)}
          className="mt-1.5 h-11 w-full rounded-full border border-line bg-white px-4 text-[16px] sm:text-[14px]"
        >
          {roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.title}
              {r.personas.length ? "" : " (no simulated candidate yet)"}
            </option>
          ))}
        </select>

        <p className="mt-5 text-[12.5px] font-medium text-ink">Simulated candidate</p>
        {role?.personas.length ? (
          <div
            className="mt-2 grid gap-2 sm:grid-cols-2"
            role="radiogroup"
            aria-label="Simulated candidate"
          >
            {role.personas.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={p.id === personaId}
                onClick={() => setPersonaId(p.id)}
                className={cx(
                  "rounded-[18px] border bg-white p-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  p.id === personaId ? "border-ink" : "border-line/70 hover:border-line-strong",
                )}
              >
                <span className="block text-[14px] font-medium">{p.name}</span>
                <span className="mt-0.5 block text-[12px] text-subtle">{p.seniority}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-[13px] text-muted">No simulated candidate for this role yet.</p>
        )}
        <button
          type="button"
          onClick={generate}
          disabled={generating}
          className="mt-2 text-[12.5px] text-accent underline-offset-2 hover:underline disabled:opacity-50"
        >
          {generating ? "Writing a new one…" : "Write a new simulated candidate for this role"}
        </button>

        <fieldset className="mt-6">
          <legend className="text-[12.5px] font-medium text-ink">Weak spots to include</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {SPOTS.map((s) => {
              const on = spots.has(s.kind);
              return (
                <label
                  key={s.kind}
                  className={cx(
                    "flex cursor-pointer gap-3 rounded-[18px] border bg-white p-3",
                    on ? "border-ink" : "border-line/70",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() =>
                      setSpots((cur) => {
                        const n = new Set(cur);
                        if (n.has(s.kind)) n.delete(s.kind);
                        else n.add(s.kind);
                        return n;
                      })
                    }
                    className="mt-1 h-4 w-4 accent-[var(--ink)]"
                  />
                  <span>
                    <span className="block text-[13.5px] font-medium">{s.label}</span>
                    <span className="mt-0.5 block text-[12px] text-subtle">{s.hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
          {spots.has("unknown_requirement") && role?.requirements.length ? (
            <select
              aria-label="Requirement they don't know"
              value={requirementId}
              onChange={(e) => setRequirementId(e.target.value)}
              className="mt-2 h-10 w-full rounded-full border border-line bg-white px-4 text-[16px] sm:text-[13px]"
            >
              {role.requirements.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.text}
                </option>
              ))}
            </select>
          ) : null}
        </fieldset>

        {error ? (
          <p className="mt-4 text-[13px] text-[#b42318]" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={start}
            disabled={busy || !persona}
            className="flex h-11 items-center rounded-full bg-ink px-5 text-[14px] font-medium text-white hover:bg-[#26262c] disabled:opacity-50"
          >
            {busy ? "Starting…" : "Start practice"}
          </button>
          <Pill tone="violet">Simulated candidate</Pill>
          <span className="text-[12.5px] text-subtle">
            Your voice is transcribed, never recorded.
          </span>
        </div>
      </Panel>
      {persona && role ? (
        <PersonaCard
          name={persona.name}
          role={role.title}
          seniority={persona.seniority}
          background={persona.background}
          weakSpots={SPOTS.filter((s) => spots.has(s.kind)).map((s) => s.label)}
        />
      ) : null}
    </div>
  );
}

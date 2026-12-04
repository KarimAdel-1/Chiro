"use client";

import { PersonaCard } from "@ii/ui/live";
import { PersonaCvButton } from "./persona-cv";
import type { PersonaView, WeakSpot } from "@ii/validation";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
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
  { kind: "vague_answer" },
  { kind: "cv_contradiction" },
  { kind: "self_contradiction" },
  { kind: "unknown_requirement" },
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
  const t = useTranslations("practice");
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
      // A full page load, not router.push: only the practice room's own response allows the
      // microphone (Permissions-Policy), and a client-side navigation keeps the old page's policy.
      window.location.assign(`/app/${slug}/interviews/practice/${res.data.session.id}`);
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
    setError(res.ok ? t("writing") : res.error.message);
  }

  if (!available)
    return (
      <Panel className="p-6">
        <PanelHeader title={t("needAi")} subtitle={t("needAiBody")} />
      </Panel>
    );
  if (roles.length === 0)
    return (
      <Panel className="p-6">
        <PanelHeader title={t("noRoles")} subtitle={t("noRolesBody")} />
      </Panel>
    );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      <Panel className="p-5 sm:p-6">
        <PanelHeader title={t("setup")} subtitle={t("setupBody")} />
        <label className="mt-5 block text-[12.5px] font-medium text-ink" htmlFor="practice-role">
          {t("role")}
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
              {r.personas.length ? "" : ` ${t("noPersonaYet")}`}
            </option>
          ))}
        </select>

        <p className="mt-5 text-[12.5px] font-medium text-ink">{t("persona")}</p>
        {role?.personas.length ? (
          <div
            className="mt-2 grid gap-2 sm:grid-cols-2"
            role="radiogroup"
            aria-label={t("persona")}
          >
            {role.personas.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={p.id === personaId}
                onClick={() => setPersonaId(p.id)}
                className={cx(
                  "rounded-[18px] border bg-white p-3 text-start transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  p.id === personaId ? "border-ink" : "border-line/70 hover:border-line-strong",
                )}
              >
                <span className="block text-[14px] font-medium">{p.name}</span>
                <span className="mt-0.5 block text-[12px] text-subtle">{p.seniority}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-[13px] text-muted">{t("noPersona")}</p>
        )}
        <button
          type="button"
          onClick={generate}
          disabled={generating}
          className="mt-2 text-[12.5px] text-accent underline-offset-2 hover:underline disabled:opacity-50"
        >
          {generating ? t("generating") : t("generate")}
        </button>

        <fieldset className="mt-6">
          <legend className="text-[12.5px] font-medium text-ink">{t("weakSpots")}</legend>
          <p className="mt-1 text-[12px] leading-relaxed text-subtle">{t("weakSpotsHint")}</p>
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
                    <span className="block text-[13.5px] font-medium">
                      {t(`spots.${s.kind}.label`)}
                    </span>
                    <span className="mt-0.5 block text-[12px] text-subtle">
                      {t(`spots.${s.kind}.hint`)}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {spots.has("unknown_requirement") && role?.requirements.length ? (
            <select
              aria-label={t("unknownRequirement")}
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
            {busy ? t("starting") : t("start")}
          </button>
          <Pill tone="violet">{t("persona")}</Pill>
          <span className="text-[12.5px] text-subtle">{t("privacy")}</span>
        </div>
      </Panel>
      {persona && role ? (
        <PersonaCard
          name={persona.name}
          role={role.title}
          seniority={persona.seniority}
          background={persona.background}
          weakSpots={SPOTS.filter((s) => spots.has(s.kind)).map((s) => t(`spots.${s.kind}.label`))}
          action={<PersonaCvButton name={persona.name} cv={persona.cv} />}
        />
      ) : null}
    </div>
  );
}

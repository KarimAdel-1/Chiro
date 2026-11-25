"use client";

import type { RequirementPriority } from "@ii/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import type { RequirementView } from "@/lib/views/roles";
import { Icon } from "../icons";
import { cx } from "../ui";
import { FormError, PrimaryButton, SecondaryButton } from "./forms";
import { Panel, PanelHeader, Pill } from "./kit";

type Item = { key: string; id?: string; text: string; priority: RequirementPriority };

let seq = 0;
const toItems = (list: RequirementView[]): Item[] =>
  list.map((r) => ({ key: r.id, id: r.id, text: r.text, priority: r.priority }));

/**
 * The role's ordered must-have / nice-to-have list (Req 3). Kept items keep their IDs, so later
 * phases can cite them. Keyboard-operable: move up/down buttons instead of drag-and-drop.
 */
export function RequirementsEditor({
  workspaceId,
  roleId,
  requirements,
  editable,
}: {
  workspaceId: string;
  roleId: string;
  requirements: RequirementView[];
  editable: boolean;
}) {
  const router = useRouter();
  const t = useTranslations("requirements");
  const c = useTranslations("common");
  const [items, setItems] = useState<Item[]>(() => toItems(requirements));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty =
    JSON.stringify(items.map(({ id, text, priority }) => ({ id, text, priority }))) !==
    JSON.stringify(requirements.map(({ id, text, priority }) => ({ id, text, priority })));

  const update = (key: string, patch: Partial<Item>) =>
    setItems((list) => list.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const move = (index: number, by: -1 | 1) =>
    setItems((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item!);
      return next;
    });

  async function save() {
    const cleaned = items.filter((i) => i.text.trim());
    setPending(true);
    setError(null);
    const res = await api<{ requirements: RequirementView[] }>(
      `/workspaces/${workspaceId}/roles/${roleId}/requirements`,
      {
        method: "PUT",
        body: {
          requirements: cleaned.map(({ id, text, priority }) => ({
            ...(id ? { id } : {}),
            text: text.trim(),
            priority,
          })),
        },
      },
    );
    setPending(false);
    if (!res.ok) return setError(res.error.message);
    setItems(toItems(res.data.requirements));
    router.refresh();
  }

  const must = items.filter((i) => i.priority === "must").length;
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title={t("title")}
        subtitle={t("subtitle", { must, nice: items.length - must })}
      />
      {error ? (
        <div className="mt-4">
          <FormError>{error}</FormError>
        </div>
      ) : null}
      {items.length === 0 ? (
        <p className="mt-4 rounded-2xl border border-dashed border-line p-6 text-center text-[13px] text-subtle">
          {t("none")}
          {editable ? ` ${t("noneHint")}` : ""}
        </p>
      ) : (
        <ol className="mt-4 space-y-2">
          {items.map((item, i) => (
            <li
              key={item.key}
              className="flex items-center gap-2 rounded-2xl border border-line/70 bg-white/80 p-2 pl-3"
            >
              {editable ? (
                <>
                  <label className="min-w-0 flex-1">
                    <span className="sr-only">Requirement {i + 1}</span>
                    <input
                      value={item.text}
                      maxLength={300}
                      onChange={(e) => update(item.key, { text: e.target.value })}
                      placeholder={t("placeholder")}
                      className="w-full bg-transparent text-[16px] outline-none placeholder:text-subtle sm:text-[13.5px]"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      update(item.key, { priority: item.priority === "must" ? "nice" : "must" })
                    }
                    aria-label={t("priority", {
                      p: item.priority === "must" ? t("mustLong") : t("niceLong"),
                    })}
                    className="shrink-0"
                  >
                    <Pill tone={item.priority === "must" ? "violet" : "grey"} dot={false}>
                      {item.priority === "must" ? t("must") : t("nice")}
                    </Pill>
                  </button>
                  <IconButton
                    icon="chevronDown"
                    label={t("moveUp")}
                    className="rotate-180"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  />
                  <IconButton
                    icon="chevronDown"
                    label={t("moveDown")}
                    disabled={i === items.length - 1}
                    onClick={() => move(i, 1)}
                  />
                  <IconButton
                    icon="close"
                    label={t("remove")}
                    onClick={() => setItems((list) => list.filter((x) => x.key !== item.key))}
                  />
                </>
              ) : (
                <>
                  <span className="min-w-0 flex-1 text-[13.5px]">{item.text}</span>
                  <Pill tone={item.priority === "must" ? "violet" : "grey"} dot={false}>
                    {item.priority === "must" ? t("must") : t("nice")}
                  </Pill>
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      {editable ? (
        <div className="mt-4 flex flex-wrap justify-between gap-2">
          <SecondaryButton
            onClick={() =>
              setItems((list) => [...list, { key: `new-${++seq}`, text: "", priority: "must" }])
            }
          >
            <Icon name="plus" className="h-4 w-4" /> {t("add")}
          </SecondaryButton>
          <PrimaryButton onClick={save} disabled={!dirty || pending}>
            {pending ? c("saving") : t("save")}
          </PrimaryButton>
        </div>
      ) : null}
    </Panel>
  );
}

export function IconButton({
  icon,
  label,
  onClick,
  disabled,
  className,
}: {
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
    >
      <Icon name={icon} className={cx("h-4 w-4", className)} />
      <span className="sr-only">{label}</span>
    </button>
  );
}

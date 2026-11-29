"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { uiDir, type UiLocale } from "@/i18n/config";
import { api } from "@/lib/api-client";
import type {
  CandidateDetailView,
  CandidateListView,
  CandidateRowView,
  TimelineEventView,
} from "@/lib/views/candidates";
import type { InterviewListView, InterviewView, ScheduleOptionsView } from "@/lib/views/interviews";
import { experienceYears } from "@/lib/views/profile";
import type { StageView } from "@/lib/views/roles";
import { NOT_SCORED } from "@/lib/views/score";
import { Icon } from "../icons";
import { Avatar } from "../marketing/animated/kit";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { CvCoverage } from "./cv-coverage";
import { LocalDateTime } from "./local-time";
import { MoveStageDialog } from "./move-stage";
import { ScheduleInterviewDialog } from "./schedule-interview";
import { ScoreChip, StageChip, Tag } from "./kit";
import { ScoreRing } from "./score-ring";
import { TimelineList } from "./timeline-list";

/** Default stage keys with their own words (designs: "New", "Offered"); others use their label. */
const TAB_KEYS = new Set(["applied", "screening", "interview", "assessment", "offer"]);

const dateFmtFor = (locale: string) =>
  new Intl.DateTimeFormat(locale === "en" ? undefined : locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

type Filters = {
  q?: string;
  role?: string;
  stage?: string;
  page: number;
  sort?: "recent" | "score";
};

/**
 * Candidates table (designs/ TalentsPro + Sakrome): pill tabs, search, selection, side drawer.
 * Rows are candidate × role applications from the server; tabs, search, the role filter and
 * pagination live in the URL (Req 9.4, 12.2).
 */
export function CandidatesTable({
  base,
  workspaceId,
  list,
  stages,
  filters,
  roleFilter,
  canMove,
  schedule = null,
  aiEnabled = false,
}: {
  base: string;
  workspaceId: string;
  list: CandidateListView;
  stages: StageView[];
  filters: Filters;
  roleFilter: { id: string; title: string } | null;
  canMove: boolean;
  /** Scheduling from the drawer, for `interviews.manage` (spec 05 Req 10.3). */
  schedule?: { options: ScheduleOptionsView; currentUserId: string } | null;
  aiEnabled?: boolean;
}) {
  const t = useTranslations("candidates");
  const locale = useLocale();
  const dateFmt = dateFmtFor(locale);
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState(filters.q ?? "");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<CandidateRowView | null>(null);
  const rows = list.rows;
  const rowKey = (r: CandidateRowView) => r.application?.id ?? r.candidateId;

  const go = useCallback(
    (next: Partial<Filters>) => {
      const merged = { ...filters, page: 1, ...next };
      const params = new URLSearchParams();
      if (merged.q) params.set("q", merged.q);
      if (merged.role) params.set("role", merged.role);
      if (merged.stage) params.set("stage", merged.stage);
      if (merged.page > 1) params.set("page", String(merged.page));
      if (merged.sort === "score") params.set("sort", "score");
      const qs = params.toString();
      startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
    },
    [filters, pathname, router],
  );

  // Search as you type, debounced; the server filters by name or role title.
  useEffect(() => {
    if (query.trim() === (filters.q ?? "")) return;
    const t = window.setTimeout(() => go({ q: query.trim() || undefined }), 300);
    return () => window.clearTimeout(t);
  }, [query, filters.q, go]);

  const tabs = [
    { id: undefined, label: t("all") },
    ...stages
      .filter((s) => s.kind !== "closed")
      .map((s) => ({ id: s.key, label: TAB_KEYS.has(s.key) ? t(`tab.${s.key}`) : s.label })),
  ];
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));
  const allChecked = rows.length > 0 && rows.every((r) => selected.has(rowKey(r)));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const filtered = Boolean(filters.q || filters.role || filters.stage);
  // Spec 03 D14: 2–5 selected applications of one role, each with a confirmed score.
  const picked = rows.filter((r) => selected.has(rowKey(r)) && r.application);
  const compare =
    picked.length >= 2 &&
    picked.length <= 5 &&
    picked.length === selected.size &&
    new Set(picked.map((r) => r.application!.roleId)).size === 1 &&
    picked.every(
      (r) =>
        r.application!.score.state === "confirmed" || r.application!.score.state === "insufficient",
    )
      ? { roleId: picked[0]!.application!.roleId, ids: picked.map((r) => r.application!.id) }
      : null;

  return (
    <div className="rounded-[24px] border border-white/90 bg-white/55 p-3 backdrop-blur-xl sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-3">
        <div
          className="-mx-1 flex w-[calc(100%+0.5rem)] gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] sm:mx-0 sm:w-auto sm:flex-wrap sm:px-0"
          role="tablist"
          aria-label={t("stage")}
        >
          {tabs.map((tab) => {
            const on = filters.stage === tab.id;
            return (
              <button
                key={tab.id ?? "all"}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => go({ stage: tab.id })}
                className={cx(
                  "relative h-10 shrink-0 rounded-full px-4 text-[13px] transition-colors",
                  on ? "text-white" : "bg-white/80 text-muted hover:text-ink",
                )}
              >
                {on ? (
                  <motion.span
                    layoutId="cand-tab"
                    className="absolute inset-0 rounded-full bg-ink"
                    transition={{ type: "spring", stiffness: 420, damping: 36 }}
                  />
                ) : null}
                <span className="relative">{tab.label}</span>
              </button>
            );
          })}
        </div>
        <label className="flex h-10 w-full items-center gap-2 rounded-full bg-white px-4 sm:w-60">
          <Icon name="search" className="h-4 w-4 text-subtle" />
          <span className="sr-only">{t("search")}</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("searchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-subtle sm:text-[13px]"
          />
        </label>
      </div>

      {roleFilter ? (
        <div className="px-1 pb-3">
          <button
            type="button"
            onClick={() => go({ role: undefined })}
            className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1.5 text-[12px] text-accent-strong"
          >
            {roleFilter.title} <Icon name="close" className="h-3 w-3" />
            <span className="sr-only">{t("removeRole")}</span>
          </button>
        </div>
      ) : null}

      <div className={cx("transition-opacity", pending && "opacity-60")}>
        {/* Phones: tappable cards instead of a wide table. */}
        <ul className="space-y-2 md:hidden">
          {rows.map((r) => (
            <li key={rowKey(r)}>
              <button
                type="button"
                onClick={() => setOpen(r)}
                className="flex w-full items-center gap-3 rounded-[18px] bg-white/80 p-3 text-start transition-colors active:bg-white"
              >
                <Avatar name={r.fullName} size={42} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">{r.fullName}</span>
                  <span className="block truncate text-[12px] text-subtle">
                    {r.application?.roleTitle ?? t("noRole")}
                  </span>
                  <span className="mt-2 flex flex-wrap gap-1.5">
                    {r.application ? <StageChip stage={r.application.stage} /> : null}
                    <ScoreChip score={r.application?.score ?? NOT_SCORED} />
                  </span>
                </span>
                <Icon
                  name="chevronDown"
                  className="h-4 w-4 shrink-0 -rotate-90 text-subtle rtl:rotate-90"
                />
              </button>
            </li>
          ))}
          {rows.length === 0 ? (
            <li className="py-12 text-center text-[13px] text-subtle">
              {filtered ? t("noMatch") : t("none")}
            </li>
          ) : null}
        </ul>

        <div className="hidden overflow-x-auto rounded-[20px] bg-white/80 md:block">
          <table className="w-full min-w-[820px] text-start text-[13.5px]">
            <thead className="text-[12.5px] text-subtle">
              <tr className="border-b border-line">
                <th className="w-12 py-3.5 ps-5">
                  <Check
                    checked={allChecked}
                    onChange={() => setSelected(allChecked ? new Set() : new Set(rows.map(rowKey)))}
                    label={t("selectAll")}
                  />
                </th>
                <th className="py-3.5 text-start font-normal">{t("name")}</th>
                <th
                  className="py-3.5 text-start font-normal"
                  aria-sort={filters.sort === "score" ? "descending" : "none"}
                >
                  <button
                    type="button"
                    onClick={() => go({ sort: filters.sort === "score" ? undefined : "score" })}
                    className="inline-flex items-center gap-1 hover:text-ink"
                    title={t("sortScore")}
                  >
                    {t("score")}
                    <Icon
                      name="chevronDown"
                      className={cx(
                        "h-3.5 w-3.5 transition-opacity",
                        filters.sort === "score" ? "opacity-100" : "opacity-30",
                      )}
                    />
                  </button>
                </th>
                <th className="py-3.5 text-start font-normal">{t("appliedRole")}</th>
                <th className="py-3.5 text-start font-normal">{t("stage")}</th>
                <th className="py-3.5 text-start font-normal">{t("applied")}</th>
                <th className="py-3.5 pe-5 text-end font-normal">{t("actions")}</th>
              </tr>
            </thead>
            <tbody>
              <AnimatePresence initial={false}>
                {rows.map((r, i) => (
                  <motion.tr
                    key={rowKey(r)}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.3, ease: EASE_OUT, delay: i * 0.025 }}
                    onClick={() => setOpen(r)}
                    className={cx(
                      "cursor-pointer border-b border-line/60 transition-colors last:border-0 hover:bg-surface/70",
                      selected.has(rowKey(r)) && "bg-accent-soft/50",
                    )}
                  >
                    <td className="py-3 ps-5" onClick={(e) => e.stopPropagation()}>
                      <Check
                        checked={selected.has(rowKey(r))}
                        onChange={() => toggle(rowKey(r))}
                        label={t("select", { name: r.fullName })}
                      />
                    </td>
                    <td className="py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={r.fullName} size={36} />
                        <div className="min-w-0">
                          <p className="truncate font-medium">{r.fullName}</p>
                          <p className="truncate text-[11.5px] text-subtle">{r.email ?? "—"}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3">
                      <ScoreChip score={r.application?.score ?? NOT_SCORED} />
                    </td>
                    <td className="py-3">{r.application?.roleTitle ?? "—"}</td>
                    <td className="py-3">
                      {r.application ? <StageChip stage={r.application.stage} /> : "—"}
                    </td>
                    <td className="py-3 text-muted">
                      {dateFmt.format(new Date(r.application?.appliedAt ?? r.candidateCreatedAt))}
                    </td>
                    <td className="py-3 pe-5">
                      <div className="flex justify-end gap-1 text-muted">
                        <Link
                          href={`${base}/candidates/${r.candidateId}`}
                          onClick={(e) => e.stopPropagation()}
                          className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white hover:text-ink"
                        >
                          <Icon name="doc" className="h-4 w-4" />
                          <span className="sr-only">{t("openProfile", { name: r.fullName })}</span>
                        </Link>
                      </div>
                    </td>
                  </motion.tr>
                ))}
              </AnimatePresence>
            </tbody>
          </table>
          {rows.length === 0 ? (
            <p className="py-14 text-center text-[13px] text-subtle">
              {filtered ? t("noMatch") : t("none")}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-2 pt-4 text-[12.5px] text-subtle">
        <span className="flex flex-wrap items-center gap-2">
          {compare ? (
            <Link
              href={`${base}/roles/${compare.roleId}/compare?apps=${compare.ids.join(",")}`}
              className="inline-flex h-8 items-center rounded-full bg-ink px-3.5 text-[12.5px] font-medium text-white"
            >
              {t("compare", { n: compare.ids.length })}
            </Link>
          ) : selected.size >= 2 ? (
            <span title={t("compareTitle")}>{t("compareHint")} ·</span>
          ) : null}
          {selected.size ? (
            <span className="text-ink">{t("selected", { n: selected.size })} · </span>
          ) : null}
          {t("showing", { n: rows.length, total: list.total })}
        </span>
        {pages > 1 ? (
          <nav className="flex items-center gap-1" aria-label={t("pages")}>
            {pageNumbers(list.page, pages).map((p, i) =>
              p === null ? (
                <span key={`gap-${i}`} className="px-1">
                  …
                </span>
              ) : (
                <button
                  key={p}
                  type="button"
                  onClick={() => go({ page: p })}
                  aria-current={p === list.page ? "page" : undefined}
                  className={cx(
                    "flex h-8 w-8 items-center justify-center rounded-full transition-colors",
                    p === list.page ? "bg-ink text-white" : "text-muted hover:bg-white",
                  )}
                >
                  {p}
                </button>
              ),
            )}
          </nav>
        ) : null}
      </div>

      <CandidateDrawer
        row={open}
        base={base}
        workspaceId={workspaceId}
        stages={stages}
        canMove={canMove}
        schedule={schedule}
        aiEnabled={aiEnabled}
        onClose={() => setOpen(null)}
      />
    </div>
  );
}

/** 1 … 4 5 6 … 12 */
function pageNumbers(page: number, pages: number): (number | null)[] {
  const want = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  const sorted = [...want].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1]! > 1) out.push(null);
    out.push(p);
  });
  return out;
}

function Check({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <label className="relative flex h-5 w-5 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="peer absolute inset-0 cursor-pointer opacity-0"
        aria-label={label}
      />
      <span
        className={cx(
          "flex h-5 w-5 items-center justify-center rounded-md border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent",
          checked ? "border-ink bg-ink text-white" : "border-line-strong bg-white",
        )}
      >
        {checked ? <Icon name="check" className="h-3.5 w-3.5" /> : null}
      </span>
    </label>
  );
}

/* ------------------------------------------------------------------ Drawer */

const DRAWER_TABS = ["overview", "ratings", "activity"] as const;

type Loaded =
  | { state: "loading" }
  | { state: "error"; message: string }
  | {
      state: "ready";
      detail: CandidateDetailView;
      events: TimelineEventView[];
      /** The application's next scheduled interview (Req 10.7). */
      next: InterviewView | null;
    };

function CandidateDrawer({
  row,
  base,
  workspaceId,
  stages,
  canMove,
  schedule,
  aiEnabled,
  onClose,
}: {
  row: CandidateRowView | null;
  base: string;
  workspaceId: string;
  stages: StageView[];
  canMove: boolean;
  schedule: { options: ScheduleOptionsView; currentUserId: string } | null;
  aiEnabled: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("candidates");
  const locale = useLocale() as UiLocale;
  const [tab, setTab] = useState<(typeof DRAWER_TABS)[number]>("overview");
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [moving, setMoving] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setTab("overview");
    if (!row) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !moving && !scheduling && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [row, onClose, moving, scheduling]);

  // Profile and activity are fetched when the drawer opens (not in the list query).
  useEffect(() => {
    if (!row) return;
    let live = true;
    setLoaded({ state: "loading" });
    const path = `/workspaces/${workspaceId}/candidates/${row.candidateId}`;
    const appId = row.application?.id;
    void Promise.all([
      api<{ candidate: CandidateDetailView }>(path),
      api<{ events: TimelineEventView[] }>(`${path}/timeline`),
      appId
        ? api<InterviewListView>(
            `/workspaces/${workspaceId}/interviews?applicationId=${appId}&status=scheduled`,
          )
        : Promise.resolve(null),
    ]).then(([d, t, i]) => {
      if (!live) return;
      if (!d.ok) return setLoaded({ state: "error", message: d.error.message });
      if (!t.ok) return setLoaded({ state: "error", message: t.error.message });
      const now = Date.now();
      const next =
        i && i.ok
          ? (i.data.items.find(
              (v) => Date.parse(v.scheduledAt) + v.plannedDurationMin * 60_000 > now,
            ) ?? null)
          : null;
      setLoaded({ state: "ready", detail: d.data.candidate, events: t.data.events, next });
    });
    return () => {
      live = false;
    };
  }, [row, workspaceId, reload]);

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  const detail = loaded.state === "ready" ? loaded.detail : null;
  // The stage shown is the live one after a move, not the row's (possibly stale) copy.
  const app = row?.application
    ? (detail?.applications.find((a) => a.id === row.application!.id) ?? null)
    : null;
  const stage = app?.stage ?? row?.application?.stage ?? null;
  const stageWithPosition = stage
    ? { ...stage, position: stages.find((s) => s.id === stage.id)?.position ?? 0 }
    : null;

  // Portal: the table sits in a backdrop-filter panel, which would trap position: fixed.
  return createPortal(
    <AnimatePresence>
      {row ? (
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
            aria-label={row.fullName}
            dir={uiDir(locale)}
            lang={locale}
            data-lenis-prevent
            className="fixed inset-y-3 end-3 z-50 flex w-[min(440px,calc(100vw-24px))] flex-col overflow-hidden rounded-[26px] border border-white bg-white"
            initial={{ x: uiDir(locale) === "rtl" ? "-105%" : "105%" }}
            animate={{ x: 0 }}
            exit={{ x: uiDir(locale) === "rtl" ? "-105%" : "105%" }}
            transition={{ duration: 0.45, ease: EASE_OUT }}
          >
            <div className="flex-1 overflow-y-auto overscroll-contain">
              <div className="px-6 pt-6">
                <div className="flex items-start justify-between">
                  <Avatar name={row.fullName} size={68} />
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-line text-muted hover:text-ink"
                  >
                    <Icon name="close" className="h-4 w-4" />
                    <span className="sr-only">{t("close")}</span>
                  </button>
                </div>
                <h2 className="mt-4 text-[24px] font-medium tracking-[-0.02em]">{row.fullName}</h2>
                <div className="mt-3 flex items-center justify-between gap-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <Icon name="roles" className="h-[18px] w-[18px]" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-medium">
                        {row.application?.roleTitle ?? t("noRole")}
                      </p>
                      {row.application?.roleTeam ? (
                        <p className="truncate text-[12px] text-accent-strong">
                          {row.application.roleTeam}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <ScoreRing value={row?.application?.score.value ?? null} />
                    <div className="text-[11.5px]">
                      <p className="text-subtle">{t("confirmedScore")}</p>
                      <p className="font-medium">
                        {row?.application?.score.state === "confirmed"
                          ? t("coverage", { n: Math.round(row.application.score.coverage * 100) })
                          : row?.application?.score.state === "insufficient"
                            ? t("insufficient")
                            : t("notScored")}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex gap-6 border-b border-line px-6 text-[13px]">
                {DRAWER_TABS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setTab(d)}
                    className={cx(
                      "relative pb-3 transition-colors",
                      tab === d ? "text-ink" : "text-subtle hover:text-ink",
                    )}
                  >
                    {t(`drawer.${d}`)}
                    {tab === d ? (
                      <motion.span
                        layoutId="drawer-tab"
                        className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-accent"
                      />
                    ) : null}
                  </button>
                ))}
              </div>

              <AnimatePresence mode="wait">
                <motion.div
                  key={tab}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.25, ease: EASE_OUT }}
                  className="space-y-5 px-6 py-5"
                >
                  {loaded.state === "loading" ? (
                    <p className="text-[13px] text-subtle">{t("loading")}</p>
                  ) : loaded.state === "error" ? (
                    <p className="text-[13px] text-danger">{loaded.message}</p>
                  ) : tab === "overview" ? (
                    <Overview
                      row={row}
                      base={base}
                      workspaceId={workspaceId}
                      detail={loaded.detail}
                      next={loaded.next}
                      stage={stageWithPosition}
                      canAnalyse={Boolean(schedule)}
                      aiEnabled={aiEnabled}
                      onMove={canMove && app ? () => setMoving(true) : undefined}
                    />
                  ) : tab === "ratings" ? (
                    <p className="rounded-2xl border border-dashed border-line p-6 text-center text-[13px] text-subtle">
                      {t("ratingsEmpty")}
                    </p>
                  ) : (
                    <TimelineList events={loaded.events} />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-line p-4">
              {schedule && app && app.stage.kind === "active" ? (
                <button
                  type="button"
                  onClick={() => setScheduling(true)}
                  className="flex h-11 items-center justify-center gap-2 rounded-full border border-line text-[13px] font-medium hover:bg-surface"
                >
                  <Icon name="calendar" className="h-4 w-4" /> {t("schedule")}
                </button>
              ) : (
                <Link
                  href={`${base}/interviews`}
                  className="flex h-11 items-center justify-center gap-2 rounded-full border border-line text-[13px] font-medium hover:bg-surface"
                >
                  <Icon name="calendar" className="h-4 w-4" /> {t("interviews")}
                </Link>
              )}
              <Link
                href={`${base}/candidates/${row.candidateId}`}
                className="flex h-11 items-center justify-center gap-2 rounded-full bg-ink text-[13px] font-medium text-white hover:bg-[#26262c]"
              >
                {t("fullProfile")} <Icon name="arrowRight" className="h-4 w-4 rtl:rotate-180" />
              </Link>
            </div>
          </motion.aside>
          {app ? (
            <MoveStageDialog
              key={`move-${app.id}`}
              open={moving}
              onClose={() => setMoving(false)}
              onMoved={() => setReload((n) => n + 1)}
              workspaceId={workspaceId}
              applicationId={app.id}
              candidateName={row.fullName}
              roleTitle={app.roleTitle}
              currentStageId={app.stage.id}
              stages={stages}
            />
          ) : null}
          {app && schedule && scheduling ? (
            <ScheduleInterviewDialog
              key={`schedule-${app.id}`}
              open
              onClose={() => setScheduling(false)}
              onDone={() => setReload((n) => n + 1)}
              workspaceId={workspaceId}
              options={schedule.options}
              applications={[{ id: app.id, candidateName: row.fullName, roleTitle: app.roleTitle }]}
              currentUserId={schedule.currentUserId}
            />
          ) : null}
        </>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

function Overview({
  row,
  base,
  workspaceId,
  detail,
  next,
  stage,
  canAnalyse,
  aiEnabled,
  onMove,
}: {
  row: CandidateRowView;
  base: string;
  workspaceId: string;
  detail: CandidateDetailView;
  next: InterviewView | null;
  stage: { label: string; kind: StageView["kind"]; position: number } | null;
  canAnalyse: boolean;
  aiEnabled: boolean;
  onMove?: () => void;
}) {
  const t = useTranslations("candidates");
  const dateFmt = dateFmtFor(useLocale());
  const profile = detail.profile?.data;
  const years = profile ? experienceYears(profile.experience) : null;
  return (
    <>
      <div className="grid grid-cols-[1.3fr_1fr] gap-4 rounded-2xl border border-line p-4 text-[12.5px]">
        <ul className="min-w-0 space-y-2.5 text-muted">
          <li className="flex items-center gap-2">
            <Icon name="roles" className="h-4 w-4 shrink-0" />
            {years === null ? t("expUnknown") : t("years", { n: years })}
          </li>
          <li className="flex items-center gap-2">
            <Icon name="globe" className="h-4 w-4 shrink-0" /> {detail.location ?? "—"}
          </li>
          <li className="flex items-center gap-2">
            <Icon name="clock" className="h-4 w-4 shrink-0" /> {detail.availability ?? "—"}
          </li>
          <li className="flex min-w-0 items-center gap-2">
            <Icon name="doc" className="h-4 w-4 shrink-0" />
            <span className="truncate">{detail.email ?? "—"}</span>
          </li>
        </ul>
        <dl className="space-y-3 border-s border-line ps-4">
          <div>
            <dt className="text-subtle">{t("source")}</dt>
            <dd className="mt-0.5 font-medium">{detail.source ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-subtle">{t("applied")}</dt>
            <dd className="mt-0.5 font-medium">
              {dateFmt.format(new Date(row.application?.appliedAt ?? row.candidateCreatedAt))}
            </dd>
          </div>
        </dl>
      </div>
      {profile?.skills.length ? (
        <div>
          <p className="text-[13px] font-medium">{t("skills")}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {profile.skills.map((s) => (
              <Tag key={s.id}>{s.text}</Tag>
            ))}
          </div>
        </div>
      ) : null}
      <div className="rounded-2xl bg-accent-soft/70 p-4">
        <p className="flex items-center gap-2 text-[13px] font-medium text-accent-strong">
          <Icon name="spark" className="h-4 w-4" /> {t("cvSummary")}
        </p>
        <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
          {profile?.summary?.text ?? (detail.documents.length ? t("cvPending") : t("noCv"))}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl border border-line p-4">
          <p className="text-[12.5px] text-subtle">{t("currentStage")}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {stage ? <StageChip stage={stage} /> : <span className="text-[12.5px]">—</span>}
          </div>
          {onMove ? (
            <button
              type="button"
              onClick={onMove}
              className="mt-3 text-[12.5px] font-medium text-accent-strong hover:underline"
            >
              {t("moveStage")}
            </button>
          ) : null}
        </div>
        <div className="rounded-2xl border border-line p-4">
          <p className="text-[12.5px] text-subtle">{t("nextInterview")}</p>
          {next ? (
            <Link
              href={`${base}/interviews/${next.id}`}
              className="mt-3 flex items-start gap-2 text-[12.5px] font-medium hover:underline"
            >
              <Icon name="calendar" className="mt-0.5 h-4 w-4 shrink-0 text-subtle" />
              <span className="min-w-0">
                {next.roundLabel} · <LocalDateTime iso={next.scheduledAt} />
              </span>
            </Link>
          ) : (
            <p className="mt-3 flex items-center gap-2 text-[12.5px] font-medium">
              <Icon name="calendar" className="h-4 w-4 text-subtle" />
              {t("notScheduled")}
            </p>
          )}
        </div>
      </div>
      {row.application ? (
        <div className="rounded-2xl border border-line p-4">
          <p className="text-[13px] font-medium">{t("cvVsReq")}</p>
          <CvCoverage
            workspaceId={workspaceId}
            applicationId={row.application.id}
            initial={null}
            canAnalyse={canAnalyse}
            aiEnabled={aiEnabled}
          />
        </div>
      ) : null}
    </>
  );
}

"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { defaultLabel } from "@/i18n/labels";
import { api } from "@/lib/api-client";
import type { CandidateRowView } from "@/lib/views/candidates";
import type { StageView } from "@/lib/views/roles";
import { Avatar } from "../marketing/animated/kit";
import { cx } from "../ui";
import { ScoreChip } from "./kit";

type Card = CandidateRowView & { application: NonNullable<CandidateRowView["application"]> };

const DAY = 86_400_000;

/**
 * The pipeline board: one column per stage, a card per application. Drag a card (mouse, touch,
 * or keyboard: focus the card, Space, arrow keys, Space) to another column to move it; the move
 * is the same API as the "Move stage" dialog, shown at once and undone if the server refuses.
 * Columns scroll inside themselves; the board scrolls sideways.
 */
export function CandidatesBoard({
  base,
  workspaceId,
  rows,
  stages,
  canMove,
}: {
  base: string;
  workspaceId: string;
  rows: CandidateRowView[];
  stages: StageView[];
  canMove: boolean;
}) {
  const t = useTranslations("pipelineBoard");
  const d = useTranslations("defaults");
  const router = useRouter();
  const [cards, setCards] = useState<Card[]>(() => rows.filter((r): r is Card => !!r.application));
  const [dragging, setDragging] = useState<Card | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);

  // New server data (after a move or a filter change) replaces the local copy.
  useEffect(() => setCards(rows.filter((r): r is Card => !!r.application)), [rows]);

  const columns = useMemo(() => [...stages].sort((a, b) => a.position - b.position), [stages]);
  const byStage = useMemo(() => {
    const m = new Map<string, Card[]>();
    for (const c of cards)
      m.set(c.application.stage.id, [...(m.get(c.application.stage.id) ?? []), c]);
    return m;
  }, [cards]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const nameOf = (id: string | number) =>
    cards.find((c) => c.application.id === id)?.fullName ?? "";
  const stageName = (id: string | number) => {
    const s = columns.find((c) => c.id === id);
    return s ? defaultLabel(d, "stage", s.label) : "";
  };

  const onStart = (e: DragStartEvent) => {
    setError(null);
    setDragging(cards.find((c) => c.application.id === e.active.id) ?? null);
  };

  const onEnd = async (e: DragEndEvent) => {
    setDragging(null);
    const card = cards.find((c) => c.application.id === e.active.id);
    const to = columns.find((s) => s.id === e.over?.id);
    if (!card || !to || to.id === card.application.stage.id) return;
    const before = cards;
    setCards((all) =>
      all.map((c) =>
        c.application.id === card.application.id
          ? {
              ...c,
              application: {
                ...c.application,
                stage: {
                  id: to.id,
                  key: to.key,
                  label: to.label,
                  kind: to.kind,
                  position: to.position,
                },
                stageChangedAt: new Date().toISOString(),
              },
            }
          : c,
      ),
    );
    setMoving(card.application.id);
    const res = await api(`/workspaces/${workspaceId}/applications/${card.application.id}/stage`, {
      method: "POST",
      body: { toStageId: to.id },
    });
    setMoving(null);
    if (!res.ok) {
      setCards(before);
      setError(t("moveFailed", { name: card.fullName, reason: res.error.message }));
      return;
    }
    router.refresh();
  };

  if (!cards.length)
    return (
      <p className="rounded-[24px] bg-white/70 p-8 text-center text-[13.5px] text-subtle">
        {t("empty")}
      </p>
    );

  return (
    <section aria-label={t("label")} className="grid gap-3">
      <p className="text-[12.5px] text-subtle">{canMove ? t("hint") : t("readOnly")}</p>
      {error ? (
        <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-2.5 text-[13px] text-danger">
          {error}
        </p>
      ) : null}
      <DndContext
        sensors={sensors}
        onDragStart={onStart}
        onDragEnd={onEnd}
        onDragCancel={() => setDragging(null)}
        accessibility={{
          screenReaderInstructions: { draggable: t("srInstructions") },
          announcements: {
            onDragStart: ({ active }) => t("srPicked", { name: nameOf(active.id) }),
            onDragOver: ({ active, over }) =>
              over
                ? t("srOver", { name: nameOf(active.id), stage: stageName(over.id) })
                : t("srNowhere", { name: nameOf(active.id) }),
            onDragEnd: ({ active, over }) =>
              over
                ? t("srDropped", { name: nameOf(active.id), stage: stageName(over.id) })
                : t("srNowhere", { name: nameOf(active.id) }),
            onDragCancel: ({ active }) => t("srCancelled", { name: nameOf(active.id) }),
          },
        }}
      >
        <div
          data-lenis-prevent
          className="-mx-1 flex snap-x gap-3 overflow-x-auto overscroll-x-contain px-1 pb-2"
        >
          {columns.map((s) => (
            <Column
              key={s.id}
              stage={s}
              title={defaultLabel(d, "stage", s.label)}
              cards={byStage.get(s.id) ?? []}
              base={base}
              canMove={canMove}
              moving={moving}
              countLabel={(n) => t("count", { n })}
              daysLabel={(n) => t("days", { n })}
              emptyLabel={t("emptyColumn")}
            />
          ))}
        </div>
        <DragOverlay dropAnimation={null}>
          {dragging ? (
            <CardBody card={dragging} daysLabel={(n) => t("days", { n })} lifted />
          ) : null}
        </DragOverlay>
      </DndContext>
    </section>
  );
}

function Column({
  stage,
  title,
  cards,
  base,
  canMove,
  moving,
  countLabel,
  daysLabel,
  emptyLabel,
}: {
  stage: StageView;
  title: string;
  cards: Card[];
  base: string;
  canMove: boolean;
  moving: string | null;
  countLabel: (n: number) => string;
  daysLabel: (n: number) => string;
  emptyLabel: string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id, disabled: !canMove });
  return (
    <div
      ref={setNodeRef}
      className={cx(
        "flex w-[272px] shrink-0 snap-start flex-col rounded-[24px] p-2.5 transition-colors",
        isOver ? "bg-accent-soft ring-2 ring-accent/40" : "bg-white/55",
      )}
    >
      <header className="flex items-center justify-between px-1.5 pt-1 pb-2.5">
        <h3 className="flex items-center gap-2 text-[13.5px] font-medium">
          <span
            aria-hidden
            className={cx(
              "h-2 w-2 rounded-full",
              stage.kind === "hired"
                ? "bg-success"
                : stage.kind === "closed"
                  ? "bg-line-strong"
                  : "bg-accent",
            )}
          />
          {title}
        </h3>
        <span className="text-[12px] text-subtle tabular-nums">{countLabel(cards.length)}</span>
      </header>
      <ul
        data-lenis-prevent
        className="grid max-h-[calc(100dvh-22rem)] min-h-24 content-start gap-2 overflow-y-auto overscroll-contain"
      >
        {cards.length ? (
          cards.map((c) => (
            <DraggableCard
              key={c.application.id}
              card={c}
              base={base}
              canMove={canMove}
              busy={moving === c.application.id}
              daysLabel={daysLabel}
            />
          ))
        ) : (
          <li className="rounded-2xl border border-dashed border-line-strong px-3 py-6 text-center text-[12px] text-subtle">
            {emptyLabel}
          </li>
        )}
      </ul>
    </div>
  );
}

function DraggableCard({
  card,
  base,
  canMove,
  busy,
  daysLabel,
}: {
  card: Card;
  base: string;
  canMove: boolean;
  busy: boolean;
  daysLabel: (n: number) => string;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: card.application.id,
    disabled: !canMove,
  });
  return (
    <li
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      className={cx(
        "rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-accent",
        canMove && "cursor-grab touch-manipulation active:cursor-grabbing",
        isDragging && "opacity-40",
        busy && "animate-pulse-soft",
      )}
    >
      <CardBody card={card} href={`${base}/candidates/${card.candidateId}`} daysLabel={daysLabel} />
    </li>
  );
}

function CardBody({
  card,
  href,
  daysLabel,
  lifted = false,
}: {
  card: Card;
  href?: string;
  daysLabel: (n: number) => string;
  lifted?: boolean;
}) {
  const days = Math.max(
    0,
    Math.floor((Date.now() - new Date(card.application.stageChangedAt).getTime()) / DAY),
  );
  const name = href ? (
    <Link
      href={href}
      className="truncate text-[13.5px] font-medium hover:underline"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {card.fullName}
    </Link>
  ) : (
    <span className="truncate text-[13.5px] font-medium">{card.fullName}</span>
  );
  return (
    <div
      className={cx(
        "grid gap-2 rounded-2xl border border-line bg-surface-raised p-3",
        lifted && "w-[252px] rotate-1 border-accent/40",
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Avatar name={card.fullName} size={28} />
        <div className="grid min-w-0">
          {name}
          <span className="truncate text-[12px] text-subtle">{card.application.roleTitle}</span>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <ScoreChip score={card.application.score} />
        <span className="text-[11.5px] text-subtle tabular-nums">{daysLabel(days)}</span>
      </div>
    </div>
  );
}

import Link from "next/link";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { defaultLabel } from "@/i18n/labels";
import type { StageKind } from "@ii/shared";
import type { Score } from "@/lib/views/score";
import { Icon, type IconName } from "../icons";
import { CountUp } from "../motion/count-up";
import { cx } from "../ui";

/**
 * /app building blocks (designs/ TalentsPro + Sakrome): frosted white panels on a warm canvas,
 * round icon buttons, big light numbers, soft chips. Flat: borders, no shadows.
 */

export function Panel({
  children,
  className,
  id,
  as: Tag = "section",
}: {
  children: ReactNode;
  className?: string;
  /** An anchor to link to (for example `#session`). */
  id?: string;
  as?: "section" | "div" | "aside" | "article";
}) {
  return (
    <Tag
      id={id}
      className={cx(
        "rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl",
        className,
      )}
    >
      {children}
    </Tag>
  );
}

export function PanelHeader({
  title,
  subtitle,
  action,
  className,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex items-start justify-between gap-3", className)}>
      <div className="min-w-0">
        <h2 className="text-[17px] font-medium tracking-[-0.01em] text-ink">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-[12px] text-subtle">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function RoundButton({
  icon,
  label,
  href,
  className,
}: {
  icon: IconName;
  label: string;
  href?: string;
  className?: string;
}) {
  const cls = cx(
    "flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line/70 bg-white text-ink transition-colors hover:bg-surface",
    className,
  );
  const inner = (
    <>
      <Icon name={icon} className="h-4 w-4" />
      <span className="sr-only">{label}</span>
    </>
  );
  return href ? (
    <Link href={href} className={cls}>
      {inner}
    </Link>
  ) : (
    <button type="button" className={cls}>
      {inner}
    </button>
  );
}

/** Big light number with a small icon label underneath (header stats in the designs). */
export function BigStat({
  value,
  label,
  icon,
  pad = 0,
  delay = 0,
}: {
  value: number;
  label: string;
  icon?: IconName;
  pad?: number;
  delay?: number;
}) {
  return (
    <div className="min-w-0 sm:min-w-[88px]">
      <p className="text-[34px] leading-none font-light tracking-[-0.045em] text-ink tabular-nums sm:text-[52px]">
        {pad ? (
          <span>{String(value).padStart(pad, "0")}</span>
        ) : (
          <CountUp to={value} duration={1.6} delay={delay} />
        )}
      </p>
      <p className="mt-2 flex items-center gap-1.5 text-[11.5px] whitespace-nowrap text-subtle sm:text-[12px]">
        {icon ? <Icon name={icon} className="h-3.5 w-3.5 shrink-0" /> : null}
        <span className="truncate">{label}</span>
      </p>
    </div>
  );
}

export function PageIntro({
  title,
  subtitle,
  crumbs,
  stats,
  compact = false,
}: {
  title: string;
  subtitle?: string;
  crumbs?: { label: string; href?: string }[];
  stats?: ReactNode;
  /** Breadcrumbs only, the title kept for screen readers (the live rooms, to fit the window). */
  compact?: boolean;
}) {
  const ta = useTranslations("a11y");
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5 px-1 pt-1 pb-1 sm:pt-2">
      <div className="min-w-0">
        {crumbs ? (
          <nav aria-label={ta("breadcrumb")} className="mb-2 flex items-center gap-1.5 text-[13px]">
            {crumbs.map((c, i) => (
              <span key={c.label} className="flex items-center gap-1.5">
                {i > 0 ? (
                  <Icon name="chevronDown" className="h-3 w-3 -rotate-90 text-subtle" />
                ) : null}
                {c.href ? (
                  <Link href={c.href} className="text-subtle hover:text-ink">
                    {c.label}
                  </Link>
                ) : (
                  <span className="text-muted">{c.label}</span>
                )}
              </span>
            ))}
          </nav>
        ) : null}
        <h1
          className={
            compact
              ? "sr-only"
              : "text-[26px] leading-tight font-normal tracking-[-0.03em] text-ink sm:text-[34px]"
          }
        >
          {title}
        </h1>
        {subtitle && !compact ? <p className="mt-1.5 text-[14px] text-muted">{subtitle}</p> : null}
      </div>
      {stats ? (
        <div className="grid w-full grid-cols-3 gap-3 sm:flex sm:w-auto sm:flex-wrap sm:gap-x-14 sm:gap-y-4">
          {stats}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Two-column page body: the left rail (assistant + widgets) and the main area. On phones both
 * columns dissolve into one stack (`contents`), so a page can lift the rail items that matter most
 * (today's schedule, the to-do list) right under the intro with <Priority>.
 */
export function Columns({
  intro,
  rail,
  children,
}: {
  intro?: ReactNode;
  rail: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start xl:grid-cols-[320px_minmax(0,1fr)]">
      <div className="contents lg:col-start-2 lg:row-start-1 lg:grid lg:min-w-0 lg:grid-cols-[minmax(0,1fr)] lg:gap-4">
        {intro ? <div className="-order-6 min-w-0 lg:order-none">{intro}</div> : null}
        {children}
      </div>
      <div className="contents lg:sticky lg:top-[92px] lg:col-start-1 lg:row-start-1 lg:grid lg:min-w-0 lg:grid-cols-[minmax(0,1fr)] lg:gap-4">
        {rail}
      </div>
    </div>
  );
}

const PRIORITY = ["-order-5", "-order-4", "-order-3", "-order-2", "-order-1"] as const;

/**
 * Phone ordering inside <Columns>: rank 1 comes first, then 2, …; anything without a rank follows
 * in source order. Desktop keeps the source order. `desktopOnly` hides the item on phones.
 */
export function Priority({
  rank,
  desktopOnly = false,
  className,
  children,
}: {
  rank?: 1 | 2 | 3 | 4 | 5;
  desktopOnly?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cx(
        "min-w-0 lg:order-none",
        rank ? PRIORITY[rank - 1] : undefined,
        desktopOnly && "hidden lg:block",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-full border border-line/70 bg-white/80 px-2.5 py-1 text-[11px] whitespace-nowrap text-muted",
        className,
      )}
    >
      {children}
    </span>
  );
}

const TONES = {
  green: "bg-[#e7f6ee] text-[#11743d] [--dot:#22a35a]",
  amber: "bg-[#fff3df] text-[#8a5300] [--dot:#e3a21a]",
  red: "bg-[#fdecea] text-[#b42318] [--dot:#e2483d]",
  violet: "bg-[#f0ebff] text-[#4c22c9] [--dot:#7b5cf0]",
  blue: "bg-[#e9f0ff] text-[#1d4fb8] [--dot:#3b6fe0]",
  pink: "bg-[#ffeaf6] text-[#a8236b] [--dot:#ff5fae]",
  grey: "bg-[#f1f1ee] text-[#545862] [--dot:#9a9ca3]",
} as const;
export type Tone = keyof typeof TONES;

export function Pill({
  tone = "grey",
  dot = true,
  children,
  className,
}: {
  tone?: Tone;
  dot?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cx(
        "inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium whitespace-nowrap",
        TONES[tone],
        className,
      )}
    >
      {dot ? <span className="h-1.5 w-1.5 rounded-full bg-[var(--dot)]" /> : null}
      {children}
    </span>
  );
}

export function scoreTone(v: number): Tone {
  return v >= 75 ? "green" : v >= 50 ? "amber" : "red";
}

/** Confirmed score chip. Never shows a draft score outside the reviewer's view. */
export function ScoreChip({ score }: { score: Score }) {
  const t = useTranslations("kit");
  if (score.state === "insufficient")
    return (
      <Pill tone="grey" dot={false}>
        {t("insufficient")}
      </Pill>
    );
  if (score.state === "awaiting_review")
    return (
      <Pill tone="violet" dot={false}>
        {t("inReview")}
      </Pill>
    );
  if (score.value === null)
    return (
      <Pill tone="grey" dot={false}>
        {t("notScored")}
      </Pill>
    );
  return <Pill tone={scoreTone(score.value)}>{score.value}</Pill>;
}

/** Tones for active stages in pipeline order (the default stages read grey → pink). */
const ACTIVE_TONES: readonly Tone[] = ["grey", "blue", "violet", "amber", "pink"];

export type StageChipStage = { label: string; kind: StageKind; position: number };

/** A workspace pipeline stage: active stages by position, hired green, closed outcomes grey. */
export function StageChip({ stage }: { stage: StageChipStage }) {
  const t = useTranslations("defaults");
  const tone =
    stage.kind === "hired"
      ? "green"
      : stage.kind === "closed"
        ? "grey"
        : ACTIVE_TONES[stage.position % ACTIVE_TONES.length]!;
  return (
    <Pill tone={tone} dot={stage.kind === "closed"}>
      {defaultLabel(t, "stage", stage.label)}
    </Pill>
  );
}

/** A soft round placeholder like the empty cells in the designs' "Hiring states" grid. */
export function EmptyCell() {
  return <span aria-hidden="true" className="block h-9 w-[86px] rounded-full bg-ink/[0.035]" />;
}

import { cx } from "@ii/ui/live";
import type { ComponentProps, ReactNode } from "react";

/** Buttons and small pieces in the dashboard's style (ink pills, white secondary pills). */

export function Button({
  variant = "primary",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: "primary" | "secondary" | "ghost" }) {
  return (
    <button
      type="button"
      className={cx(
        "flex h-10 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-ink text-white hover:bg-ink/90",
        variant === "secondary" && "border border-line/70 bg-white text-ink hover:bg-surface",
        variant === "ghost" && "text-muted hover:text-ink",
        className,
      )}
      {...props}
    />
  );
}

export function Notice({
  tone = "danger",
  children,
}: {
  tone?: "danger" | "warning" | "info";
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cx(
        "rounded-2xl px-4 py-3 text-[13px]",
        tone === "danger" && "bg-danger-soft text-danger",
        tone === "warning" && "bg-warning-soft text-warning",
        tone === "info" && "bg-white/80 text-muted",
      )}
    >
      {children}
    </div>
  );
}

export function LogoMark({ className }: { className?: string }) {
  return <img src="mark.png" alt="" aria-hidden="true" className={cx("h-6 w-6", className)} />;
}

export function AiLabel() {
  return (
    <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-strong">
      AI
    </span>
  );
}

const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});

/** Local time; the day too when it isn't today. */
export function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? `Today, ${time.format(d)}`
    : `${day.format(d)}, ${time.format(d)}`;
}

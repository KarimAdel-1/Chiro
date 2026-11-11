import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { extendTailwindMerge } from "tailwind-merge";

/** Small shared primitives. They move to packages/ui once the desktop app needs them too. */

// Later classes win over earlier ones (e.g. a `className` prop overrides a component default),
// including our custom type-scale utilities.
const merge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: ["display", "title"] }] } },
});

export function cx(...classes: (string | false | null | undefined)[]): string {
  return merge(classes.filter(Boolean).join(" "));
}

type Variant = "primary" | "secondary" | "ghost" | "danger" | "accent";
type Size = "sm" | "md" | "lg";

/** Pill buttons, as in the designs: ink primary, white secondary. Same everywhere. */
const base =
  "inline-flex items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap transition-[background-color,color,box-shadow,transform] duration-200 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100";
const variants: Record<Variant, string> = {
  primary:
    "bg-ink text-white shadow-[0_1px_0_rgb(255_255_255/0.15)_inset,0_6px_16px_-6px_rgb(13_13_16/0.5)] hover:bg-[#26262c]",
  secondary:
    "border border-line bg-surface-raised text-ink shadow-[0_1px_2px_rgb(16_12_40/0.05)] hover:border-line-strong hover:bg-white",
  ghost: "text-muted hover:bg-ink/5 hover:text-ink",
  danger: "bg-danger text-white hover:opacity-90",
  accent: "bg-accent text-accent-ink hover:bg-accent-strong",
};
const sizes: Record<Size, string> = {
  sm: "h-8 px-3.5 text-[13px]",
  md: "h-10 px-5 text-sm",
  lg: "h-12 px-6 text-[15px]",
};

export function buttonClass(variant: Variant = "primary", size: Size = "md"): string {
  return cx(base, variants[variant], sizes[size]);
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ComponentProps<"button"> & { variant?: Variant; size?: Size }) {
  return <button className={cx(buttonClass(variant, size), className)} {...props} />;
}

export function ButtonLink({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ComponentProps<typeof Link> & { variant?: Variant; size?: Size }) {
  return <Link className={cx(buttonClass(variant, size), className)} {...props} />;
}

export function Container({ className, ...props }: ComponentProps<"div">) {
  return (
    <div className={cx("mx-auto w-full max-w-7xl px-5 sm:px-8 lg:px-12", className)} {...props} />
  );
}

/** Section label: a small pill with an aurora dot. Used above every section title. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={cx(
        "inline-flex items-center gap-2 rounded-full border border-line bg-surface-raised/70 px-3 py-1 text-xs font-medium text-muted",
        className,
      )}
    >
      <span aria-hidden="true" className="bg-aurora h-1.5 w-1.5 rounded-full" />
      {children}
    </p>
  );
}

/** Standard card surface. `glass` for cards over the aurora, `solid` elsewhere. */
export function Card({
  tone = "solid",
  className,
  ...props
}: ComponentProps<"div"> & { tone?: "solid" | "glass" }) {
  return (
    <div
      className={cx(
        "rounded-3xl",
        tone === "glass" ? "glass" : "border border-line bg-surface-raised",
        className,
      )}
      {...props}
    />
  );
}

export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "accent" | "success" | "warning";
  children: ReactNode;
}) {
  const tones = {
    neutral: "bg-surface text-muted border-line",
    accent: "bg-accent-soft text-accent-strong border-transparent",
    success: "bg-success-soft text-success border-transparent",
    warning: "bg-warning-soft text-warning border-transparent",
  };
  return (
    <span
      className={cx(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

export function Field({
  label,
  hint,
  error,
  id,
  ...props
}: ComponentProps<"input"> & { label: string; hint?: string; error?: string | null; id: string }) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={cx(
          "block h-11 w-full rounded-xl border bg-surface-raised px-3.5 text-sm text-ink transition-colors placeholder:text-subtle",
          "focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30",
          error ? "border-danger" : "border-line",
        )}
        {...props}
      />
      {hint && !error ? (
        <p id={`${id}-hint`} className="text-xs text-subtle">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Alert({
  tone = "danger",
  children,
}: {
  tone?: "danger" | "success" | "warning";
  children: ReactNode;
}) {
  const tones = {
    danger: "bg-danger-soft text-danger",
    success: "bg-success-soft text-success",
    warning: "bg-warning-soft text-warning",
  };
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cx("rounded-xl px-3.5 py-2.5 text-sm", tones[tone])}
    >
      {children}
    </div>
  );
}

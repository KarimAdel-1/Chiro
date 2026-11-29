"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useId, useState, type ComponentProps, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { createPortal } from "react-dom";
import { Icon } from "../icons";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";

/**
 * Form controls and the dialog used by the /app actions (create role, add candidate, move
 * stage…). Same look as the rest of /app: flat, ink primary buttons, no shadows. Inputs are
 * 16 px on phones so iOS doesn't zoom (ui.md).
 */

const control =
  "block w-full rounded-2xl border border-line bg-white px-3.5 text-[16px] text-ink outline-none transition-colors placeholder:text-subtle focus:border-accent focus:ring-2 focus:ring-accent/25 sm:text-[13.5px]";

export function FieldShell({
  label,
  hint,
  error,
  htmlFor,
  children,
  className,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  htmlFor: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("min-w-0 space-y-1.5", className)}>
      <label htmlFor={htmlFor} className="block text-[12.5px] font-medium text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} className="text-[12px] text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[12px] text-subtle">{hint}</p>
      ) : null}
    </div>
  );
}

export function TextInput({
  label,
  hint,
  error,
  className,
  ...props
}: ComponentProps<"input"> & { label: string; hint?: string; error?: string | null }) {
  const id = useId();
  return (
    <FieldShell
      label={label}
      hint={hint}
      error={error}
      htmlFor={props.id ?? id}
      className={className}
    >
      <input
        id={props.id ?? id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${props.id ?? id}-error` : undefined}
        className={cx(control, "h-11", error && "border-danger")}
        {...props}
      />
    </FieldShell>
  );
}

export function TextArea({
  label,
  hint,
  error,
  className,
  ...props
}: ComponentProps<"textarea"> & { label: string; hint?: string; error?: string | null }) {
  const id = useId();
  return (
    <FieldShell
      label={label}
      hint={hint}
      error={error}
      htmlFor={props.id ?? id}
      className={className}
    >
      <textarea
        id={props.id ?? id}
        aria-invalid={error ? true : undefined}
        className={cx(control, "min-h-24 py-2.5 leading-relaxed", error && "border-danger")}
        {...props}
      />
    </FieldShell>
  );
}

export function SelectInput({
  label,
  hint,
  error,
  className,
  children,
  ...props
}: ComponentProps<"select"> & { label: string; hint?: string; error?: string | null }) {
  const id = useId();
  return (
    <FieldShell
      label={label}
      hint={hint}
      error={error}
      htmlFor={props.id ?? id}
      className={className}
    >
      <select id={props.id ?? id} className={cx(control, "h-11 pr-8")} {...props}>
        {children}
      </select>
    </FieldShell>
  );
}

export function PrimaryButton({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cx(
        "flex h-10 items-center justify-center gap-2 rounded-full bg-ink px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#26262c] disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}

export function SecondaryButton({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cx(
        "flex h-10 items-center justify-center gap-2 rounded-full border border-line bg-white px-4 text-[13px] font-medium text-ink transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-[13px] text-danger">
      {children}
    </p>
  );
}

/** Field-level messages from a 400 VALIDATION response (`details.issues[].path`). */
export function fieldErrors(details: unknown): Record<string, string> {
  const issues = (details as { issues?: { path: string; message: string }[] } | undefined)?.issues;
  const out: Record<string, string> = {};
  for (const i of issues ?? []) {
    const key = i.path.split(".")[0] ?? "";
    out[key] ??= i.message;
  }
  return out;
}

/**
 * Modal dialog through a portal (frosted panels trap `position: fixed`, ui.md). Centered on
 * wide screens, a bottom sheet on phones. Escape and the scrim close it.
 */
export function Dialog({
  open,
  title,
  description,
  onClose,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const tc = useTranslations("common");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  const titleId = useId();
  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {open ? (
        <>
          <motion.div
            key="scrim"
            className="fixed inset-0 z-[60] bg-ink/20 backdrop-blur-[2px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <div className="pointer-events-none fixed inset-0 z-[61] flex items-end justify-center sm:items-center sm:p-6">
            <motion.div
              key="dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              data-lenis-prevent
              className={cx(
                "pointer-events-auto flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[26px] border border-white bg-white sm:rounded-[26px]",
                wide ? "sm:max-w-[640px]" : "sm:max-w-[480px]",
              )}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ duration: 0.3, ease: EASE_OUT }}
            >
              <div className="flex items-start justify-between gap-4 px-6 pt-6">
                <div className="min-w-0">
                  <h2 id={titleId} className="text-[19px] font-medium tracking-[-0.02em]">
                    {title}
                  </h2>
                  {description ? (
                    <p className="mt-1 text-[13px] text-muted">{description}</p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line text-muted hover:text-ink"
                >
                  <Icon name="close" className="h-4 w-4" />
                  <span className="sr-only">{tc("close")}</span>
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5">
                {children}
              </div>
              {footer ? (
                <div className="flex justify-end gap-2 border-t border-line px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                  {footer}
                </div>
              ) : null}
            </motion.div>
          </div>
        </>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

import { PixelGhost } from "@ii/ui";
import type { ReactNode } from "react";
import { cx } from "../ui";

/**
 * An empty list with Chiro's ghost guide: the ghost, one line that says what's (not) here and
 * what to do next, and an optional action. Kiroween mischief that still tells you what to tap.
 */
export function GhostEmpty({
  children,
  action,
  className,
  compact = false,
}: {
  children: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cx(
        "flex flex-col items-center gap-3 text-center text-[13px] text-subtle",
        compact ? "py-5" : "py-10",
        className,
      )}
    >
      <PixelGhost className={compact ? "h-10 w-10" : "h-14 w-14"} />
      <div className="max-w-xs leading-relaxed">{children}</div>
      {action}
    </div>
  );
}

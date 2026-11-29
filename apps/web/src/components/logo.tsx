import { PixelBat } from "@ii/ui";
import Link from "next/link";
import { cx } from "./ui";

/** Brand mark: Chiro's pixel bat, wings up (drawn as SVG, crisp at any size). */
export function LogoMark({ className }: { className?: string }) {
  return <PixelBat className={cx("h-7 w-7 shrink-0", className)} />;
}

/** Mark + wordmark. */
export function Logo({ href = "/", className }: { href?: string; className?: string }) {
  return (
    <Link
      href={href}
      className={cx(
        "flex shrink-0 items-center gap-2 text-[17px] font-semibold tracking-[-0.035em] whitespace-nowrap text-ink",
        className,
      )}
    >
      <LogoMark className="h-7 w-9" />
      <span>Chiro</span>
    </Link>
  );
}

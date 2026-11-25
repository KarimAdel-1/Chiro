import Image from "next/image";
import Link from "next/link";
// 128 px copy of the master artwork (kiviro-mark.png, 481 px): sharp for a 28 px mark on 4×
// screens. Images aren't optimized at runtime (next.config.ts `images.unoptimized`, ADR-021),
// so the file is pre-sized instead of shipping the 166 KB master on every page.
import mark from "@/assets/kiviro-mark-128.png";
import { cx } from "./ui";

/** Brand mark: the Kiviro ribbon "K" (transparent PNG cut from the master artwork). */
export function LogoMark({ className }: { className?: string }) {
  return (
    <Image
      src={mark}
      alt=""
      aria-hidden="true"
      priority
      sizes="64px"
      className={cx("h-7 w-7 shrink-0 object-contain", className)}
    />
  );
}

/** Mark + wordmark. The wordmark is live text until a high-resolution version exists. */
export function Logo({ href = "/", className }: { href?: string; className?: string }) {
  return (
    <Link
      href={href}
      className={cx(
        "flex shrink-0 items-center gap-2 text-[17px] font-semibold tracking-[-0.035em] whitespace-nowrap text-ink",
        className,
      )}
    >
      <LogoMark />
      <span>Kiviro</span>
    </Link>
  );
}

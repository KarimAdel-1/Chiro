import Image from "next/image";
import Link from "next/link";
import mark from "@/assets/kivra-mark.png";
import { cx } from "./ui";

/** Brand mark: the Kivra ribbon "K" (transparent PNG cut from the master artwork). */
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
      <span>Kivra</span>
    </Link>
  );
}

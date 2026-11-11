import type { ReactNode } from "react";
import { FadeIn, RevealLines } from "../motion/reveal";
import { cx, Eyebrow } from "../ui";

/**
 * The one section-heading pattern used on every marketing page (designs/landing): eyebrow pill,
 * a title whose lines rise out of a mask, and an optional description/action on the right.
 */
export function SectionHeading({
  eyebrow,
  title,
  description,
  action,
  align = "split",
  className,
}: {
  eyebrow?: string;
  /** One entry per line, so line breaks are designed, not accidental. */
  title: ReactNode[];
  description?: ReactNode;
  action?: ReactNode;
  align?: "split" | "center" | "left";
  className?: string;
}) {
  const centered = align === "center";
  return (
    <div
      className={cx(
        "grid content-start gap-6 self-start",
        align === "split" && "lg:grid-cols-[1.35fr_1fr] lg:items-end lg:gap-16",
        centered && "mx-auto max-w-3xl justify-items-center text-center",
        className,
      )}
    >
      <div className={cx(centered && "flex flex-col items-center")}>
        {eyebrow ? (
          <FadeIn y={8}>
            <Eyebrow>{eyebrow}</Eyebrow>
          </FadeIn>
        ) : null}
        <RevealLines lines={title} className={cx("text-title text-ink", eyebrow && "mt-5")} />
      </div>
      {description || action ? (
        <FadeIn
          delay={0.25}
          className={cx(
            "space-y-4",
            align === "split" && "lg:justify-self-end lg:pb-1.5",
            centered && "flex flex-col items-center",
          )}
        >
          {description ? (
            <p
              className={cx(
                "max-w-sm text-[13px] leading-relaxed text-muted",
                centered && "mx-auto",
              )}
            >
              {description}
            </p>
          ) : null}
          {action}
        </FadeIn>
      ) : null}
    </div>
  );
}

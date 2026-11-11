import { cx } from "../ui";

/**
 * The aurora: soft colour fields behind the site frame (designs/landing). Pure CSS radial
 * gradients (no blur filters) drifting slowly with transform-only animations, so it stays cheap.
 * `fixed` covers the viewport behind everything; `contained` fills its parent (CTA panels, auth).
 */
export function Aurora({
  variant = "fixed",
  className,
}: {
  variant?: "fixed" | "contained";
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cx(
        "pointer-events-none overflow-hidden",
        variant === "fixed" ? "fixed inset-0 -z-10" : "absolute inset-0",
        className,
      )}
    >
      <div className="animate-aurora-drift absolute -top-[18%] left-[30%] h-[60vmax] w-[60vmax] rounded-full bg-[radial-gradient(closest-side,rgb(255_214_110/0.75),rgb(255_176_138/0.35)_45%,transparent_72%)]" />
      <div className="animate-aurora-drift-slow absolute top-[8%] -right-[22%] h-[64vmax] w-[64vmax] rounded-full bg-[radial-gradient(closest-side,rgb(154_134_255/0.6),rgb(214_75_239/0.22)_50%,transparent_74%)]" />
      <div className="animate-aurora-drift absolute -bottom-[26%] -left-[18%] h-[62vmax] w-[62vmax] rounded-full bg-[radial-gradient(closest-side,rgb(255_143_214/0.62),rgb(255_176_138/0.22)_52%,transparent_74%)]" />
      <div className="animate-aurora-drift-slow absolute -bottom-[30%] left-[38%] h-[58vmax] w-[58vmax] rounded-full bg-[radial-gradient(closest-side,rgb(169_150_255/0.55),rgb(214_75_239/0.18)_50%,transparent_72%)]" />
      <div className="animate-aurora-drift absolute top-[30%] -left-[26%] h-[44vmax] w-[44vmax] rounded-full bg-[radial-gradient(closest-side,rgb(255_214_110/0.35),transparent_70%)]" />
    </div>
  );
}

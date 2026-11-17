import { motion } from "motion/react";
import type { ReactNode } from "react";

/**
 * Small building blocks for the live panels, in the dashboard's style (ui.md: frosted panels on
 * the canvas, no shadows, solid ink bars, the aurora only for the Copilot mark). They mirror
 * `apps/web/src/components/app/kit.tsx` so the desktop renderer doesn't depend on the web app.
 */

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Panel({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <section
      aria-label={label}
      className={cx(
        "rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl",
        className,
      )}
    >
      {children}
    </section>
  );
}

export function PanelHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-[17px] font-medium tracking-[-0.01em] text-ink">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-[12px] text-subtle">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

const TONES = {
  green: "bg-[#e7f6ee] text-[#11743d] [--dot:#22a35a]",
  amber: "bg-[#fff3df] text-[#8a5300] [--dot:#e3a21a]",
  red: "bg-[#fdecea] text-[#b42318] [--dot:#e2483d]",
  violet: "bg-[#f0ebff] text-[#4c22c9] [--dot:#7b5cf0]",
  blue: "bg-[#e9f0ff] text-[#1d4fb8] [--dot:#3b6fe0]",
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
      {dot ? (
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--dot)]" />
      ) : null}
      {children}
    </span>
  );
}

const AVATAR_TONES = [
  "from-[#ffd29a] to-[#ff9f7a] text-[#7a3412]",
  "from-[#d9ccff] to-[#a98bff] text-[#3f2596]",
  "from-[#bdf0d8] to-[#7fd6b0] text-[#145c3e]",
  "from-[#ffd0ea] to-[#ff94c8] text-[#7d1550]",
  "from-[#c9dcff] to-[#8fb2ff] text-[#1d3f8f]",
];

export function Avatar({ name, size = 30, tone }: { name: string; size?: number; tone?: number }) {
  const initials = name
    .split(/\s+/)
    .map((p) => p[0] ?? "")
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const t = tone ?? [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_TONES.length;
  return (
    <span
      aria-hidden="true"
      className={cx(
        "flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br font-semibold",
        AVATAR_TONES[t],
      )}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
    >
      {initials}
    </span>
  );
}

export function StatusDot({
  tone,
  pulse = false,
}: {
  tone: "red" | "green" | "amber" | "grey";
  pulse?: boolean;
}) {
  const c = {
    red: "bg-[#e2483d]",
    green: "bg-[#22a35a]",
    amber: "bg-[#e3a21a]",
    grey: "bg-[#9a9ca3]",
  }[tone];
  return (
    <span aria-hidden="true" className="relative flex h-2 w-2">
      {pulse ? (
        <motion.span
          className={cx("absolute inset-0 rounded-full", c)}
          animate={{ scale: [1, 2.2], opacity: [0.5, 0] }}
          transition={{ duration: 1.4, repeat: Infinity, ease: "easeOut" }}
        />
      ) : null}
      <span className={cx("relative h-2 w-2 rounded-full", c)} />
    </span>
  );
}

/** A level meter while someone is speaking (no analysis of the voice, just "audio is flowing"). */
export function Voice({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cx("flex h-4 items-end gap-[3px]", className)}>
      {[0.45, 0.9, 0.6, 1, 0.5].map((h, i) => (
        <motion.span
          key={i}
          className="w-[3px] rounded-full bg-ink"
          animate={{ height: [`${h * 40}%`, `${h * 100}%`, `${h * 55}%`] }}
          transition={{
            duration: 0.8 + i * 0.07,
            repeat: Infinity,
            repeatType: "mirror",
            ease: "easeInOut",
          }}
        />
      ))}
    </span>
  );
}

const ICONS = {
  mic: "M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm6-3a6 6 0 0 1-12 0m6 6v3",
  check: "m5 12.5 4.5 4.5L19 7.5",
  spark: "M12 3.5 13.9 9l5.6 1.9-5.6 1.9L12 18.5l-1.9-5.7L4.5 11l5.6-1.9L12 3.5Z",
  send: "M4.5 12h14m-6-6 6 6-6 6",
  pin: "M9 4h6l-1 6 3 3H7l3-3-1-6Zm3 9v7",
  flag: "M6 21V4m0 0h10l-2 4 2 4H6",
  close: "M6 6l12 12M18 6 6 18",
} as const;
export type LiveIconName = keyof typeof ICONS;

export function LiveIcon({ name, className }: { name: LiveIconName; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

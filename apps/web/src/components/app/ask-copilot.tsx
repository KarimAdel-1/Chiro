"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "../icons";
import { cx } from "../ui";

const CHIPS: { icon: IconName; key: "gaps" | "pipeline" | "insights" }[] = [
  { icon: "search", key: "gaps" },
  { icon: "roles", key: "pipeline" },
  { icon: "reports", key: "insights" },
];

/** "Ask" card from the designs: warm glow, headline, quick chips and an ask field. */
export function AskCopilot({
  base,
  compact = false,
  className,
}: {
  base: string;
  compact?: boolean;
  className?: string;
}) {
  const t = useTranslations("askCopilot");
  const router = useRouter();
  const [q, setQ] = useState("");
  const go = (prompt: string) => router.push(`${base}/assistant?q=${encodeURIComponent(prompt)}`);

  return (
    <section
      aria-label={t("title")}
      className={cx(
        "relative isolate flex flex-col overflow-hidden rounded-[24px] border border-white/90 bg-white/60 p-5 backdrop-blur-xl",
        compact ? "lg:min-h-[300px]" : "lg:min-h-[420px]",
        className,
      )}
    >
      {/* Glow */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="animate-aurora-drift absolute top-[18%] -left-[20%] h-[78%] w-[110%] rounded-full bg-[radial-gradient(closest-side,rgb(255_214_110/0.75),rgb(255_143_214/0.45)_55%,transparent)] blur-2xl" />
        <div className="animate-aurora-drift-slow absolute top-[2%] -right-[30%] h-[70%] w-[80%] rounded-full bg-[radial-gradient(closest-side,rgb(154_134_255/0.45),transparent)] blur-2xl" />
      </div>

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-aurora text-white">
            <Icon name="spark" className="h-[18px] w-[18px]" />
          </span>
          <span className="text-[14px] font-medium">{t("title")}</span>
          <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] text-muted">
            {t("preview")}
          </span>
        </div>
        <Link
          href={`${base}/assistant`}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white/80 text-ink hover:bg-white"
        >
          <Icon name="arrowUpRight" className="h-4 w-4" />
          <span className="sr-only">{t("open")}</span>
        </Link>
      </div>

      <p className="mt-auto pt-6 text-[20px] leading-[1.3] font-light tracking-[-0.02em] text-ink lg:pt-10 lg:text-[22px]">
        {t.rich("headline", { b: (c) => <span className="font-medium">{c}</span> })}
      </p>

      <div className="mt-4 flex flex-wrap gap-1.5">
        {CHIPS.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => go(t(`chips.${c.key}.prompt`))}
            className="flex items-center gap-1.5 rounded-full border border-white bg-white/60 px-2.5 py-1.5 text-[11.5px] text-muted transition-colors hover:bg-white hover:text-ink"
          >
            <Icon name={c.icon} className="h-3.5 w-3.5" />
            {t(`chips.${c.key}.label`)}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) go(q.trim());
        }}
        className="mt-5 flex items-center gap-2"
      >
        <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-white/90 px-4">
          <Icon name="plus" className="h-4 w-4 shrink-0 text-ink" />
          <span className="sr-only">{t("askAnything")}</span>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("placeholder")}
            className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-subtle sm:text-[13px]"
          />
        </label>
        <button
          type="submit"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent hover:bg-[#e6ddff]"
        >
          <Icon name={q ? "arrowRight" : "mic"} className="h-[18px] w-[18px]" />
          <span className="sr-only">{t("ask")}</span>
        </button>
      </form>
    </section>
  );
}

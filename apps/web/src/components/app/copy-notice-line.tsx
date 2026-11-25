"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/icons";

/**
 * "Copy notice line" (spec 06 task 18.3, Req 4.4): the current notice version's invitation line,
 * for the interview invitation, so the candidate hears about capture before the day.
 */
export function CopyNoticeLine({ line, version }: { line: string; version: number }) {
  const t = useTranslations("noticeLine");
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={line}
      aria-label={t("label", { v: version })}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(line);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
      className="flex h-10 items-center gap-2 rounded-full bg-white/80 px-4 text-[13px] font-medium text-ink transition-colors hover:bg-white"
    >
      <Icon name={copied ? "check" : "doc"} className="h-4 w-4" />
      <span aria-live="polite">{copied ? t("copied") : t("copy")}</span>
    </button>
  );
}

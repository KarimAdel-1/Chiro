"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { cx } from "../ui";

export function SettingsTabs({ tabs }: { tabs: { href: string; label: string }[] }) {
  const pathname = usePathname();
  const t = useTranslations("a11y");
  return (
    <nav aria-label={t("settingsNav")}>
      <ul className="flex flex-wrap gap-1.5">
        {tabs.map((t) => {
          const active = pathname === t.href;
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "relative flex h-10 items-center rounded-full px-4 text-[13px] whitespace-nowrap transition-colors",
                  active ? "text-white" : "bg-white/70 text-muted hover:text-ink",
                )}
              >
                {active ? (
                  <motion.span
                    layoutId="settings-tab"
                    className="absolute inset-0 rounded-full bg-ink"
                    transition={{ type: "spring", stiffness: 420, damping: 36 }}
                  />
                ) : null}
                <span className="relative">{t.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

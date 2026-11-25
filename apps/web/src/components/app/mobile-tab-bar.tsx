"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "../icons";
import { cx } from "../ui";

type Tab = { href: string; label: string; icon: IconName };

/**
 * Phone navigation: a floating frosted bar at thumb reach with labelled tabs and Copilot raised in
 * the centre. Roles (a desk task) lives in the account menu on phones.
 */
export function MobileTabBar({ base }: { base: string }) {
  const pathname = usePathname();
  const tr = useTranslations("shell");
  const left: Tab[] = [
    { href: base, label: tr("nav.home"), icon: "home" },
    { href: `${base}/candidates`, label: tr("nav.candidates"), icon: "candidates" },
  ];
  const right: Tab[] = [
    { href: `${base}/interviews`, label: tr("nav.interviews"), icon: "interviews" },
    { href: `${base}/reports`, label: tr("nav.reports"), icon: "reports" },
  ];
  const isActive = (href: string) =>
    href === base ? pathname === base : pathname.startsWith(href);
  const copilot = `${base}/assistant`;
  const copilotActive = pathname.startsWith(copilot);

  const item = (t: Tab) => {
    const active = isActive(t.href);
    return (
      <Link
        key={t.href}
        href={t.href}
        aria-current={active ? "page" : undefined}
        className={cx(
          "relative flex flex-col items-center justify-center gap-1 text-[10.5px] transition-colors",
          active ? "font-medium text-ink" : "text-subtle",
        )}
      >
        <span className="relative flex h-8 w-12 items-center justify-center">
          {active ? (
            <motion.span
              layoutId="mobile-tab"
              className="absolute inset-0 rounded-full bg-ink"
              transition={{ type: "spring", stiffness: 460, damping: 36 }}
            />
          ) : null}
          <Icon
            name={t.icon}
            className={cx("relative h-[18px] w-[18px]", active ? "text-white" : "")}
          />
        </span>
        {t.label}
      </Link>
    );
  };

  return (
    <nav
      aria-label={tr("workspaceNav")}
      className="fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-40 md:hidden"
    >
      <div className="grid h-[68px] grid-cols-5 rounded-[28px] border border-white bg-white/85 px-1 backdrop-blur-xl">
        {left.map(item)}
        <Link
          href={copilot}
          aria-current={copilotActive ? "page" : undefined}
          className="flex flex-col items-center justify-end gap-1 pb-2 text-[10.5px] font-medium text-accent-strong"
        >
          <span
            className={cx(
              "-mt-6 flex h-[52px] w-[52px] items-center justify-center rounded-full border-4 border-canvas bg-aurora text-white transition-transform",
              copilotActive && "scale-105",
            )}
          >
            <Icon name="spark" className="h-5 w-5" />
          </span>
          {tr("nav.copilot")}
        </Link>
        {right.map(item)}
      </div>
    </nav>
  );
}

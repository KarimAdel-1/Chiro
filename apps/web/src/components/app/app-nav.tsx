"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "../icons";
import { cx } from "../ui";

export type NavItem = { href: string; label: string; icon: IconName };

/**
 * Round icon navigation (designs/ TalentsPro). The active item grows into a pill with its label;
 * the pill slides between items.
 */
export function AppNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const root = items[0]?.href;
  return (
    <ul className="flex items-center gap-1.5 sm:gap-2">
      {items.map((item) => {
        const active = item.href === root ? pathname === item.href : pathname.startsWith(item.href);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={active ? "page" : undefined}
              title={item.label}
              className={cx(
                "group relative flex h-11 items-center justify-center rounded-full transition-colors",
                active ? "px-4 text-ink" : "w-11 text-muted hover:text-ink",
              )}
            >
              {active ? (
                <motion.span
                  layoutId="app-nav-pill"
                  className="absolute inset-0 rounded-full border border-white bg-white"
                  transition={{ type: "spring", stiffness: 420, damping: 36 }}
                />
              ) : (
                <span className="absolute inset-0 rounded-full border border-white/80 bg-white/55 transition-colors group-hover:bg-white" />
              )}
              <span className="relative flex items-center gap-2">
                <Icon name={item.icon} className="h-[18px] w-[18px]" />
                <span
                  className={cx("text-[13px] font-medium", active ? "hidden md:inline" : "sr-only")}
                >
                  {item.label}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

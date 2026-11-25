"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { UI_LOCALE_COOKIE, UI_LOCALE_NAMES, UI_LOCALES } from "@/i18n/config";
import { authClient } from "@/lib/auth-client";
import { Icon } from "../icons";
import { Avatar } from "../marketing/animated/kit";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";

type Ws = { workspaceId: string; slug: string; name: string; role: string };

/** Avatar button → profile, workspace switcher, settings and sign out. */
export function UserMenu({
  name,
  email,
  current,
  workspaces,
}: {
  name: string;
  email: string;
  current: Ws;
  workspaces: Ws[];
}) {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations("shell.menu");
  const locale = useLocale();
  const setLocale = (l: string) => {
    // A year, the whole site; the server reads it on the next render (i18n/request.ts).
    document.cookie = `${UI_LOCALE_COOKIE}=${l}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((o) => !o)}
        className="flex rounded-full ring-2 ring-white transition-transform active:scale-95"
      >
        <Avatar name={name} size={40} />
        <span className="sr-only">{t("open")}</span>
      </button>
      <AnimatePresence>
        {open ? (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className="absolute end-0 z-50 mt-3 w-[min(18rem,calc(100vw-2rem))] origin-top-right rounded-[22px] border border-white bg-white/95 p-2 backdrop-blur-xl"
          >
            <div className="flex items-center gap-3 px-3 py-3">
              <Avatar name={name} size={38} />
              <div className="min-w-0">
                <p className="truncate text-[14px] font-medium">{name}</p>
                <p className="truncate text-[12px] text-subtle">{email}</p>
              </div>
            </div>
            <p className="px-3 pt-2 pb-1 text-[11px] text-subtle">{t("workspaces")}</p>
            <ul>
              {workspaces.map((w) => (
                <li key={w.workspaceId}>
                  <Link
                    href={`/app/${w.slug}`}
                    role="menuitem"
                    className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] hover:bg-surface"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-ink text-[11px] font-semibold text-white">
                      {w.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{w.name}</span>
                    {w.workspaceId === current.workspaceId ? (
                      <Icon name="check" className="h-4 w-4 text-accent" />
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-1 border-t border-line pt-1">
              <MenuLink
                href={`/app/${current.slug}/roles`}
                icon="roles"
                label={t("roles")}
                className="md:hidden"
              />
              <MenuLink href="/app/new" icon="plus" label={t("newWorkspace")} />
              <MenuLink
                href={`/app/${current.slug}/settings`}
                icon="settings"
                label={t("settings")}
              />
              <MenuLink
                href={`/app/${current.slug}/settings/members`}
                icon="team"
                label={t("members")}
              />
              <button
                type="button"
                role="menuitem"
                disabled={signingOut}
                onClick={async () => {
                  setSigningOut(true);
                  await authClient.signOut();
                  router.replace("/");
                  router.refresh();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] text-muted hover:bg-surface hover:text-ink disabled:opacity-60"
              >
                <Icon name="logout" className="h-4 w-4" />
                {signingOut ? t("signingOut") : t("signOut")}
              </button>
            </div>
            <div className="mt-1 border-t border-line px-3 pt-2 pb-1">
              <p className="text-[11px] text-subtle">{t("language")}</p>
              <div className="mt-1.5 flex flex-wrap gap-1" role="group" aria-label={t("language")}>
                {UI_LOCALES.map((l) => (
                  <button
                    key={l}
                    type="button"
                    lang={l}
                    aria-pressed={l === locale}
                    onClick={() => setLocale(l)}
                    className={cx(
                      "h-7 rounded-full px-2.5 text-[12px]",
                      l === locale
                        ? "bg-ink text-white"
                        : "border border-line/70 bg-white text-muted hover:text-ink",
                    )}
                  >
                    {UI_LOCALE_NAMES[l]}
                  </button>
                ))}
              </div>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function MenuLink({
  href,
  icon,
  label,
  className,
}: {
  href: string;
  icon: "plus" | "settings" | "team" | "roles";
  label: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      role="menuitem"
      className={cx(
        "flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-muted hover:bg-surface hover:text-ink",
        className,
      )}
    >
      <Icon name={icon} className="h-4 w-4" />
      {label}
    </Link>
  );
}

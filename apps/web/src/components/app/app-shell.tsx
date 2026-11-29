import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import type { MyWorkspace } from "@ii/database";
import type { CurrentUser } from "@ii/shared";
import { Icon } from "../icons";
import { LogoMark } from "../logo";
import { AppNav, type NavItem } from "./app-nav";
import { MobileTabBar } from "./mobile-tab-bar";
import { UserMenu } from "./user-menu";
import { VerifyEmailBanner } from "./verify-email-banner";
import { isUiLocale, uiDir } from "@/i18n/config";

export function navFor(slug: string, label: (key: string) => string): NavItem[] {
  const base = `/app/${slug}`;
  return [
    { href: base, label: label("dashboard"), icon: "home" },
    { href: `${base}/candidates`, label: label("candidates"), icon: "candidates" },
    { href: `${base}/roles`, label: label("roles"), icon: "roles" },
    { href: `${base}/interviews`, label: label("interviews"), icon: "interviews" },
    { href: `${base}/reports`, label: label("reports"), icon: "reports" },
  ];
}

function TodayBadge({ locale }: { locale: string }) {
  const now = new Date();
  const day = now.getDate();
  const weekday = now.toLocaleDateString(locale, { weekday: "short" });
  const month = now.toLocaleDateString(locale, { month: "long" });
  return (
    <div className="hidden items-center gap-2 xl:flex" aria-label={now.toDateString()}>
      <span className="text-[30px] leading-none font-light tracking-[-0.04em]">{day}</span>
      <span className="text-[11px] leading-tight text-muted">
        {weekday},
        <br />
        {month}
      </span>
    </div>
  );
}

/**
 * App frame (designs/ TalentsPro): logo left, round icon navigation in the middle, date,
 * primary action, notifications and the account menu on the right. Flat canvas, solid top bar;
 * on phones the navigation moves to a bottom tab bar.
 */
export async function AppShell({
  user,
  workspace,
  workspaces,
  children,
}: {
  user: CurrentUser;
  workspace: MyWorkspace;
  workspaces: MyWorkspace[];
  children: ReactNode;
}) {
  const base = `/app/${workspace.slug}`;
  const name = user.name || user.email.split("@")[0]!;
  const t = await getTranslations("shell");
  const locale = await getLocale();
  return (
    // The app screens' language and direction (Arabic right to left); the marketing site stays
    // English and left to right.
    <div
      lang={locale}
      dir={isUiLocale(locale) ? uiDir(locale) : "ltr"}
      className="relative isolate min-h-dvh overflow-x-clip bg-canvas"
    >
      <header className="sticky top-0 z-40 border-b border-line/70 bg-canvas">
        <div className="mx-auto flex h-16 max-w-[1560px] items-center gap-3 px-4 sm:px-6 md:h-[76px]">
          <Link href={base} className="flex shrink-0 items-center gap-2" title={workspace.name}>
            <LogoMark className="h-7 w-10" />
            <span className="text-[17px] font-semibold tracking-[-0.035em] md:hidden lg:inline">
              Chiro
            </span>
          </Link>

          <nav
            aria-label={t("workspaceNav")}
            className="mx-auto hidden min-w-0 overflow-x-auto [scrollbar-width:none] md:block"
          >
            <AppNav items={navFor(workspace.slug, (k) => t(`nav.${k}`))} />
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3 md:ml-0">
            <TodayBadge locale={locale} />
            <Link
              href={`${base}/interviews?schedule=1`}
              className="hidden h-10 items-center gap-2 rounded-full bg-ink pr-2 pl-4 text-[13px] font-medium text-white transition-colors hover:bg-[#26262c] md:flex"
            >
              {t("scheduleInterview")}
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/20">
                <Icon name="plus" className="h-3.5 w-3.5" />
              </span>
            </Link>
            <button
              type="button"
              className="relative flex h-10 w-10 items-center justify-center rounded-full border border-white bg-white/80 text-ink hover:bg-white"
            >
              <Icon name="bell" className="h-[18px] w-[18px]" />
              <span className="absolute top-2.5 right-2.5 h-2 w-2 rounded-full border-2 border-white bg-aurora-magenta" />
              <span className="sr-only">{t("notifications")}</span>
            </button>
            <UserMenu name={name} email={user.email} current={workspace} workspaces={workspaces} />
          </div>
        </div>
      </header>

      {user.emailVerified ? null : <VerifyEmailBanner email={user.email} />}

      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-[1560px] outline-none px-4 pt-3 pb-[calc(104px+env(safe-area-inset-bottom))] sm:px-6 md:pt-4 md:pb-10"
      >
        {children}
      </main>

      <MobileTabBar base={base} />
    </div>
  );
}

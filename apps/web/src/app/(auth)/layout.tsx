import Link from "next/link";
import type { ReactNode } from "react";
import { getLocale, getTranslations } from "next-intl/server";
import { isUiLocale, uiDir } from "@/i18n/config";
import { Logo } from "@/components/logo";
import { FadeIn } from "@/components/motion/reveal";
import { Ribbon } from "@/components/motion/ribbon";

/** Sign-in, sign-up, password and invitation screens: the landing page's stage, one card. */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("authLayout");
  const locale = await getLocale();
  return (
    <>
      <div lang={locale} dir={isUiLocale(locale) ? uiDir(locale) : "ltr"}>
        <div className="relative isolate flex min-h-dvh flex-col overflow-clip bg-canvas">
          <Ribbon
            className="-left-[40%] w-[160%] opacity-70 sm:-left-[20%] sm:w-[120%]"
            delay={0}
          />
          <header className="relative px-5 py-6 sm:px-10">
            <Logo />
          </header>
          <main
            id="main"
            className="relative flex flex-1 items-start justify-center px-4 pt-4 pb-16 sm:pt-10"
          >
            <FadeIn trigger="mount" delay={0.2} className="w-full max-w-sm">
              {children}
            </FadeIn>
          </main>
          <footer className="relative px-4 py-6 text-center text-xs text-subtle">
            <Link href="/privacy" className="hover:text-ink">
              {t("privacy")}
            </Link>
            <span aria-hidden="true"> · </span>
            <Link href="/terms" className="hover:text-ink">
              {t("terms")}
            </Link>
          </footer>
        </div>
      </div>
    </>
  );
}

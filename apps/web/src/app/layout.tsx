import { GeistSans } from "geist/font/sans";
import localFont from "next/font/local";
import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { ApiErrorMessages } from "@/components/api-error-messages";
import { MotionPreferenceProvider } from "@/components/motion/motion-preference";
import { SmoothScroll } from "@/components/motion/smooth-scroll";
import { site } from "@/lib/site";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? "http://localhost:3000"),
  title: { default: `${site.name}: ${site.tagline}`, template: `%s · ${site.name}` },
  description: site.description,
  applicationName: site.name,
  openGraph: {
    type: "website",
    siteName: site.name,
    title: site.name,
    description: site.description,
  },
};

/**
 * Arabic text (the app screens in Arabic, and Arabic AI text anywhere): IBM Plex Sans Arabic, a
 * sans designed to sit beside Latin grotesques like Geist; the report PDF uses it too. In the
 * font stack after Geist, so Latin keeps Geist and only Arabic letters fall through to it.
 */
const plexArabic = localFont({
  variable: "--font-plex-arabic",
  display: "swap",
  src: [
    { path: "../assets/fonts/IBMPlexSansArabic-Regular.ttf", weight: "400" },
    { path: "../assets/fonts/IBMPlexSansArabic-Medium.ttf", weight: "500" },
    { path: "../assets/fonts/IBMPlexSansArabic-SemiBold.ttf", weight: "600" },
  ],
});

export const viewport: Viewport = {
  themeColor: "#f4f4f1",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${plexArabic.variable}`}>
      <body className="min-h-dvh antialiased" suppressHydrationWarning>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-white"
        >
          Skip to content
        </a>
        {/* The app screens' language and its messages (the marketing site stays English). */}
        <NextIntlClientProvider>
          <ApiErrorMessages />
          <MotionPreferenceProvider>
            <SmoothScroll>{children}</SmoothScroll>
          </MotionPreferenceProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}

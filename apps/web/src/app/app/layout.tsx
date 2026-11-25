import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: { default: "App", template: "%s · Kiviro" },
  robots: { index: false, follow: false },
};

// Every /app page depends on the signed-in user.
export const dynamic = "force-dynamic";

export default function AppRootLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-surface">{children}</div>;
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DesktopLiveWindow } from "@/components/live/desktop-window";

export const metadata: Metadata = {
  title: "Desktop live window (preview)",
  robots: { index: false },
};

/**
 * Preview of the desktop app's live window on demo data, at the size the Electron window opens
 * (spec 06 D30: same UI as the dashboard). `?view=compact` shows the always-on-top compact mode.
 * Development only; tasks 17–26 build the real renderer from the same components.
 */
export default async function DesktopLivePreview({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const { view } = await searchParams;
  return <DesktopLiveWindow compact={view === "compact"} />;
}

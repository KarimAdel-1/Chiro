"use client";

import { useEffect } from "react";

/** Hands the one-time code to the desktop app through its `kiviro://` link (spec 06 D1). */
export function OpenDesktopApp({ href, label }: { href: string; label: string }) {
  useEffect(() => {
    window.location.href = href;
  }, [href]);
  return (
    <a
      href={href}
      className="mt-6 inline-flex h-11 items-center rounded-full bg-ink px-5 text-[14px] font-medium text-white hover:bg-[#26262c]"
    >
      {label}
    </a>
  );
}

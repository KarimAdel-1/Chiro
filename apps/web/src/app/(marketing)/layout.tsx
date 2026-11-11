import type { ReactNode } from "react";
import { SiteFooter } from "@/components/marketing/site-footer";
import { SiteHeader } from "@/components/marketing/site-header";

/**
 * Public site shell: full-bleed (no frame), warm off-white canvas. Colour comes from the hero
 * ribbon and the gradient sections, as in designs/landing. `isolate` gives section backgrounds
 * (negative z-index layers) a stacking context above the canvas.
 */
export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="relative isolate flex min-h-dvh flex-col overflow-clip bg-canvas">
        <SiteHeader />
        <main id="main" className="flex-1">
          {children}
        </main>
        <SiteFooter />
      </div>
    </>
  );
}

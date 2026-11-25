import Link from "next/link";
import { productNav, resourcesNav, solutionsNav } from "@/lib/nav";
import { site } from "@/lib/site";
import { Logo } from "../logo";
import { FadeIn } from "../motion/reveal";
import { Container } from "../ui";

const columns = [
  {
    title: "Product",
    links: [
      { href: "/product", label: "Overview" },
      ...productNav.map((n) => ({ href: n.href, label: n.title })),
    ],
  },
  {
    title: "Solutions",
    links: [
      { href: "/solutions", label: "All solutions" },
      ...solutionsNav.map((n) => ({ href: n.href, label: n.title })),
    ],
  },
  {
    title: "Company",
    links: [
      ...resourcesNav.map((n) => ({ href: n.href, label: n.title })),
      { href: "/pricing", label: "Pricing" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/privacy", label: "Privacy policy" },
      { href: "/terms", label: "Terms of service" },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="relative overflow-hidden">
      <Container className="grid gap-10 border-t border-line pt-14 pb-10 md:grid-cols-[1.4fr_repeat(4,1fr)]">
        <div className="space-y-3">
          <Logo />
          <p className="max-w-xs text-sm text-muted">{site.tagline}</p>
        </div>
        {columns.map((col) => (
          <div key={col.title}>
            <h2 className="text-[13px] font-medium text-subtle">{col.title}</h2>
            <ul className="mt-3 space-y-2.5">
              {col.links.map((l) => (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    className="text-sm text-ink/80 transition-colors hover:text-ink"
                  >
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Container>
      <Container className="flex flex-wrap items-center justify-between gap-3 pb-4 text-xs text-subtle">
        <p>© 2026 {site.name}</p>
        <p>People make every hiring decision. The software supports them.</p>
      </Container>
      <FadeIn y={40} className="pointer-events-none select-none" as="div">
        <p
          aria-hidden="true"
          className="-mb-[0.22em] px-3 text-center text-[8.4vw] leading-none font-semibold tracking-[-0.06em] whitespace-nowrap text-transparent [background-image:linear-gradient(180deg,rgb(13_13_16/0.16),rgb(13_13_16/0.03))] bg-clip-text"
        >
          Kiviro
        </p>
      </FadeIn>
    </footer>
  );
}

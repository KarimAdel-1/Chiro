"use client";

import { AnimatePresence, motion, useMotionValueEvent, useScroll } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { topNav, type NavItem, type TopNav } from "@/lib/nav";
import { Icon } from "../icons";
import { Logo } from "../logo";
import { EASE_OUT } from "../motion/reveal";
import { ButtonLink, Container, cx } from "../ui";

type Menu = Extract<TopNav, { kind: "menu" }>;

/**
 * Public-site header (designs/landing): logo left, navigation centred, "Sign in" / "Sign up"
 * right. Product, Solutions and Resources open a mega-menu (hover or click; Escape closes);
 * on small screens everything collapses into an accordion menu.
 * Hides while scrolling down and slides back as soon as you scroll up (frosted once scrolled).
 */
export function SiteHeader() {
  const pathname = usePathname();
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  const { scrollY } = useScroll();
  const [hidden, setHidden] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  useMotionValueEvent(scrollY, "change", (y) => {
    const prev = scrollY.getPrevious() ?? 0;
    setScrolled(y > 12);
    // Hide on the way down (past the header), show on any scroll up.
    if (y > 120 && y > prev + 2) setHidden(true);
    else if (y < prev - 2 || y <= 120) setHidden(false);
  });

  const cancelClose = () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
  };
  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpenMenu(null), 160);
  }, []);

  useEffect(() => {
    setOpenMenu(null);
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenu(null);
        setMobileOpen(false);
      }
    };
    const onClick = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, []);

  const active = topNav.find((n): n is Menu => n.kind === "menu" && n.label === openMenu);
  const show = !hidden || openMenu !== null || mobileOpen;

  return (
    // The <header> keeps the bar's height in the page flow; the bar itself is fixed.
    <header ref={headerRef} className="relative z-50 h-[76px]">
      <motion.div
        initial={{ opacity: 0, y: 0 }}
        animate={{ opacity: 1, y: show ? 0 : "-100%" }}
        transition={{ duration: 0.45, ease: EASE_OUT }}
        className={cx(
          "fixed inset-x-0 top-0 transition-[background-color,border-color,backdrop-filter] duration-300",
          scrolled
            ? "border-b border-line/70 bg-canvas/80 backdrop-blur-xl"
            : "border-b border-transparent bg-transparent",
        )}
        onMouseLeave={scheduleClose}
        onMouseEnter={cancelClose}
      >
        <Container className="grid h-[76px] grid-cols-[1fr_auto] items-center gap-6 md:grid-cols-[1fr_auto_1fr]">
          <Logo />
          <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
            {topNav.map((item) =>
              item.kind === "link" ? (
                <Link
                  key={item.label}
                  href={item.href}
                  onMouseEnter={() => setOpenMenu(null)}
                  aria-current={pathname === item.href ? "page" : undefined}
                  className={cx(
                    "rounded-full px-3.5 py-2 text-[13px] transition-colors",
                    pathname === item.href ? "font-medium text-ink" : "text-muted hover:text-ink",
                  )}
                >
                  {item.label}
                </Link>
              ) : (
                <button
                  key={item.label}
                  type="button"
                  aria-expanded={openMenu === item.label}
                  aria-controls="mega-menu"
                  onMouseEnter={() => {
                    cancelClose();
                    setOpenMenu(item.label);
                  }}
                  onClick={() => setOpenMenu((m) => (m === item.label ? null : item.label))}
                  className={cx(
                    "flex items-center gap-1 rounded-full px-3.5 py-2 text-[13px] transition-colors",
                    openMenu === item.label ? "bg-ink/5 text-ink" : "text-muted hover:text-ink",
                  )}
                >
                  {item.label}
                  <Icon
                    name="chevronDown"
                    className={cx(
                      "h-3.5 w-3.5 transition-transform duration-300",
                      openMenu === item.label && "rotate-180",
                    )}
                  />
                </button>
              ),
            )}
          </nav>
          <div className="flex items-center justify-end gap-2">
            <span className="hidden sm:contents">
              <ButtonLink href="/sign-in" variant="secondary" size="sm">
                Sign in
              </ButtonLink>
            </span>
            <ButtonLink href="/sign-up" size="sm">
              Sign up
            </ButtonLink>
            <button
              type="button"
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileOpen}
              aria-controls="mobile-nav"
              onClick={() => setMobileOpen((o) => !o)}
              className="flex h-8 w-8 items-center justify-center rounded-full text-ink hover:bg-ink/5 md:hidden"
            >
              <Icon name={mobileOpen ? "close" : "menu"} className="h-5 w-5" />
            </button>
          </div>
        </Container>

        {/* Desktop mega-menu */}
        <AnimatePresence>
          {active ? (
            <motion.div
              id="mega-menu"
              key="mega"
              initial={{ opacity: 0, y: -10, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.985 }}
              transition={{ duration: 0.28, ease: EASE_OUT }}
              className="absolute inset-x-0 top-[68px] hidden px-5 md:block"
            >
              <div className="mx-auto max-w-[920px] overflow-hidden rounded-[24px] border border-line bg-surface-raised/95 backdrop-blur-xl">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={active.label}
                    initial={{ opacity: 0, x: 12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -12 }}
                    transition={{ duration: 0.2, ease: EASE_OUT }}
                    className="grid grid-cols-[1.7fr_1fr]"
                  >
                    <MenuItems items={active.items} overview={active.overview} />
                    <MenuFeature kind={active.feature} />
                  </motion.div>
                </AnimatePresence>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>

        {/* Mobile accordion menu */}
        <AnimatePresence>
          {mobileOpen ? (
            <motion.nav
              id="mobile-nav"
              aria-label="Mobile"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25, ease: EASE_OUT }}
              className="absolute inset-x-3 top-[68px] max-h-[calc(100dvh-90px)] overflow-y-auto rounded-3xl border border-line bg-surface-raised p-2 md:hidden"
              data-lenis-prevent
            >
              {topNav.map((item) =>
                item.kind === "link" ? (
                  <Link
                    key={item.label}
                    href={item.href}
                    className="block rounded-2xl px-4 py-3 text-[15px] font-medium text-ink hover:bg-ink/5"
                  >
                    {item.label}
                  </Link>
                ) : (
                  <MobileSection key={item.label} menu={item} />
                ),
              )}
              <Link
                href="/sign-in"
                className="block rounded-2xl px-4 py-3 text-[15px] font-medium text-ink hover:bg-ink/5"
              >
                Sign in
              </Link>
            </motion.nav>
          ) : null}
        </AnimatePresence>
      </motion.div>
    </header>
  );
}

function MenuItems({ items, overview }: { items: NavItem[]; overview?: Menu["overview"] }) {
  return (
    <ul className="grid grid-cols-2 gap-1 p-3">
      {overview ? (
        <li className="col-span-2 mb-1 border-b border-line pb-1">
          <Link
            href={overview.href}
            className="group flex items-center gap-3 rounded-2xl p-3 transition-colors hover:bg-surface"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[13.5px] font-medium text-ink">{overview.title}</span>
              <span className="mt-0.5 block text-[12px] text-muted">{overview.description}</span>
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-surface-raised text-ink transition-colors group-hover:bg-ink group-hover:text-white">
              <Icon
                name="arrowRight"
                className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5"
              />
            </span>
          </Link>
        </li>
      ) : null}
      {items.map((item, i) => (
        <motion.li
          key={item.href}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: EASE_OUT, delay: 0.03 * i }}
        >
          <Link
            href={item.href}
            className="group flex gap-3 rounded-2xl p-3 transition-colors hover:bg-surface"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface-raised text-ink transition-colors group-hover:border-transparent group-hover:bg-ink group-hover:text-white">
              <Icon name={item.icon} className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block text-[13.5px] font-medium text-ink">{item.title}</span>
              <span className="mt-0.5 block text-[12px] leading-snug text-muted">
                {item.description}
              </span>
            </span>
          </Link>
        </motion.li>
      ))}
    </ul>
  );
}

const FEATURES = {
  product: {
    href: "/#how-it-works",
    eyebrow: "See it in action",
    title: "A copilot in the room, not in the way",
    cta: "How it works",
    tone: "bg-[radial-gradient(80%_80%_at_0%_100%,rgb(255_196_110/0.9),transparent_60%),radial-gradient(80%_80%_at_100%_0%,rgb(178_140_255/0.85),transparent_60%),linear-gradient(135deg,#fff3e6,#efe6ff)]",
  },
  solutions: {
    href: "/sign-up",
    eyebrow: "Early access",
    title: "Free for teams who interview every week",
    cta: "Create a workspace",
    tone: "bg-[radial-gradient(80%_80%_at_100%_100%,rgb(255_128_196/0.75),transparent_60%),radial-gradient(70%_70%_at_0%_0%,rgb(255_214_110/0.8),transparent_60%),linear-gradient(135deg,#fff6e0,#ffe6f3)]",
  },
  resources: {
    href: "/security",
    eyebrow: "Security first",
    title: "Consent, isolation and people-in-the-loop by design",
    cta: "Read more",
    tone: "bg-[radial-gradient(80%_80%_at_100%_0%,rgb(150_168_255/0.8),transparent_60%),radial-gradient(70%_70%_at_0%_100%,rgb(178_140_255/0.6),transparent_60%),linear-gradient(135deg,#eef1ff,#f3ecff)]",
  },
} as const;

function MenuFeature({ kind }: { kind: keyof typeof FEATURES }) {
  const f = FEATURES[kind];
  return (
    <div className="p-3 pl-0">
      <Link
        href={f.href}
        className={cx(
          "group relative flex h-full min-h-[220px] flex-col justify-end overflow-hidden rounded-[18px] p-5",
          f.tone,
        )}
      >
        <p className="text-[11px] font-medium tracking-[0.02em] text-ink/70 uppercase">
          {f.eyebrow}
        </p>
        <p className="mt-2 text-[17px] leading-snug font-medium tracking-[-0.02em] text-ink">
          {f.title}
        </p>
        <span className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-ink">
          {f.cta}
          <Icon
            name="arrowRight"
            className="h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-1"
          />
        </span>
      </Link>
    </div>
  );
}

function MobileSection({ menu }: { menu: Menu }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between rounded-2xl px-4 py-3 text-[15px] font-medium text-ink hover:bg-ink/5"
      >
        {menu.label}
        <Icon
          name="chevronDown"
          className={cx("h-4 w-4 transition-transform duration-300", open && "rotate-180")}
        />
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.ul
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.3, ease: EASE_OUT }}
            className="overflow-hidden px-2"
          >
            {menu.overview ? (
              <li>
                <Link
                  href={menu.overview.href}
                  className="flex items-center gap-3 rounded-2xl px-2 py-2.5 hover:bg-ink/5"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-ink text-white">
                    <Icon name="arrowRight" className="h-4 w-4" />
                  </span>
                  <span className="text-[14px] font-medium text-ink">{menu.overview.title}</span>
                </Link>
              </li>
            ) : null}
            {menu.items.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="flex items-center gap-3 rounded-2xl px-2 py-2.5 hover:bg-ink/5"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-line text-ink">
                    <Icon name={item.icon} className="h-4 w-4" />
                  </span>
                  <span className="text-[14px] text-ink">{item.title}</span>
                </Link>
              </li>
            ))}
          </motion.ul>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

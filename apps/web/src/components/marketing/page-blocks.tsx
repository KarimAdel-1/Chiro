"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { motion } from "motion/react";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { DiagonalGlow } from "../motion/gradient-field";
import { EASE_OUT, FadeIn, FadeItem, RevealLines, RevealWords, Stagger } from "../motion/reveal";
import { ButtonLink, Container, cx } from "../ui";

/**
 * Page-level building blocks for the public site. Each page combines them differently so pages
 * feel distinct, while type, colour, spacing and motion stay consistent (ADR-018).
 */

/* ------------------------------------------------------------------------------------------ */
/* Heroes                                                                                      */

/** Centred hero with a diagonal gradient line behind it (Product, Pricing). */
export function CenteredHero({
  label,
  title,
  description,
  children,
}: {
  label: string;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="relative overflow-hidden pt-16 pb-20 sm:pt-24 sm:pb-24">
      <DiagonalGlow className="opacity-70" />
      <Container className="relative flex flex-col items-center text-center">
        <FadeIn trigger="mount" delay={0.2} y={6}>
          <p className="text-[11px] font-medium tracking-[0.04em] text-ink/70 uppercase">{label}</p>
        </FadeIn>
        <RevealWords
          text={title}
          className="text-display mt-5 max-w-[18ch] text-ink"
          delay={0.35}
        />
        {description ? (
          <FadeIn trigger="mount" delay={1} y={8}>
            <p className="mx-auto mt-6 max-w-xl text-[15px] leading-relaxed text-muted">
              {description}
            </p>
          </FadeIn>
        ) : null}
        {children ? (
          <FadeIn trigger="mount" delay={1.2} y={8} className="mt-9 w-full">
            {children}
          </FadeIn>
        ) : null}
      </Container>
    </section>
  );
}

/** Split hero: text left, a visual right (Security, Solutions, Contact). */
export function SplitHero({
  label,
  title,
  description,
  actions,
  visual,
}: {
  label: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  visual: ReactNode;
}) {
  return (
    <section className="relative overflow-hidden pt-14 pb-20 sm:pt-20 sm:pb-24">
      <Container className="grid items-center gap-14 lg:grid-cols-[1fr_1.05fr]">
        <div>
          <FadeIn trigger="mount" delay={0.2} y={6}>
            <p className="text-[11px] font-medium tracking-[0.04em] text-ink/70 uppercase">
              {label}
            </p>
          </FadeIn>
          <RevealWords
            text={title}
            className="text-display mt-5 max-w-[14ch] text-ink"
            delay={0.35}
          />
          {description ? (
            <FadeIn trigger="mount" delay={1} y={8}>
              <p className="mt-6 max-w-md text-[15px] leading-relaxed text-muted">{description}</p>
            </FadeIn>
          ) : null}
          {actions ? (
            <FadeIn trigger="mount" delay={1.15} y={8} className="mt-8 flex flex-wrap gap-2">
              {actions}
            </FadeIn>
          ) : null}
        </div>
        <FadeIn trigger="mount" delay={0.6} y={24}>
          {visual}
        </FadeIn>
      </Container>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Product feature rows                                                                        */

const TINTS = {
  warm: "bg-[radial-gradient(70%_70%_at_0%_100%,rgb(255_196_110/0.8),transparent_65%),radial-gradient(60%_60%_at_100%_0%,rgb(255_160_150/0.45),transparent_65%),linear-gradient(140deg,#fff6ea,#fdeee6)]",
  lilac:
    "bg-[radial-gradient(70%_70%_at_100%_0%,rgb(178_140_255/0.6),transparent_65%),radial-gradient(60%_60%_at_0%_100%,rgb(255_143_214/0.4),transparent_65%),linear-gradient(140deg,#f6f0ff,#fbeefa)]",
  blue: "bg-[radial-gradient(70%_70%_at_100%_100%,rgb(150_168_255/0.6),transparent_65%),radial-gradient(60%_60%_at_0%_0%,rgb(190_220_255/0.6),transparent_65%),linear-gradient(140deg,#eef3ff,#f2f0ff)]",
  peach:
    "bg-[radial-gradient(70%_70%_at_0%_0%,rgb(255_214_110/0.6),transparent_65%),radial-gradient(60%_60%_at_100%_100%,rgb(255_128_196/0.45),transparent_65%),linear-gradient(140deg,#fff8e6,#ffeef4)]",
  mint: "bg-[radial-gradient(70%_70%_at_100%_0%,rgb(140_220_190/0.55),transparent_65%),radial-gradient(60%_60%_at_0%_100%,rgb(170_200_255/0.45),transparent_65%),linear-gradient(140deg,#ecfaf3,#eef3ff)]",
  rose: "bg-[radial-gradient(70%_70%_at_0%_100%,rgb(255_143_214/0.55),transparent_65%),radial-gradient(60%_60%_at_100%_0%,rgb(154_134_255/0.45),transparent_65%),linear-gradient(140deg,#fff0f7,#f3eeff)]",
} as const;

export type Tint = keyof typeof TINTS;

export function FeatureRow({
  id,
  icon,
  title,
  lead,
  points,
  visual,
  tint,
  flip = false,
  href,
}: {
  href?: string;
  id: string;
  icon: IconName;
  title: string;
  lead: string;
  points: string[];
  visual: ReactNode;
  tint: Tint;
  flip?: boolean;
}) {
  return (
    <section id={id} className="scroll-mt-24 py-14 sm:py-20">
      <Container
        className={cx(
          "grid items-center gap-10 lg:grid-cols-2 lg:gap-20",
          flip && "lg:[&>*:first-child]:order-2",
        )}
      >
        <div>
          <FadeIn y={10}>
            <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface-raised px-3 py-1.5 text-[12.5px] font-medium text-ink">
              <Icon name={icon} className="h-4 w-4" />
              {title}
            </span>
          </FadeIn>
          <RevealLines lines={[lead]} className="text-title mt-5 max-w-[20ch] text-ink" />
          <Stagger as="ul" className="mt-8 space-y-3.5" stagger={0.08}>
            {points.map((p) => (
              <FadeItem
                as="li"
                key={p}
                className="flex gap-3 text-[14.5px] leading-relaxed text-muted"
              >
                <span className="mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-white">
                  <Icon name="check" className="h-3 w-3" strokeWidth={2.4} />
                </span>
                {p}
              </FadeItem>
            ))}
          </Stagger>
          {href ? (
            <FadeIn y={8} delay={0.2}>
              <Link
                href={href}
                className="group mt-8 inline-flex items-center gap-1.5 text-[14px] font-medium text-ink"
              >
                Learn more about {title.toLowerCase()}
                <Icon
                  name="arrowRight"
                  className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1"
                />
              </Link>
            </FadeIn>
          ) : null}
        </div>
        <FadeIn y={30}>
          <div
            className={cx(
              "relative flex min-h-[420px] items-center justify-center overflow-hidden rounded-[28px] p-6 sm:p-10",
              TINTS[tint],
            )}
          >
            <div className="relative w-full max-w-[460px]">{visual}</div>
          </div>
        </FadeIn>
      </Container>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Flow diagram (Product): nodes joined by a line GSAP draws as you scroll                      */

export function FlowDiagram({ steps }: { steps: { icon: IconName; label: string }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    gsap.registerPlugin(ScrollTrigger);
    const ctx = gsap.context(() => {
      gsap.fromTo(
        "[data-flow-line]",
        { scaleX: 0 },
        {
          scaleX: 1,
          ease: "none",
          scrollTrigger: { trigger: el, start: "top 80%", end: "bottom 55%", scrub: 1 },
        },
      );
      gsap.fromTo(
        "[data-flow-node]",
        { scale: 0.6, opacity: 0.3 },
        {
          scale: 1,
          opacity: 1,
          stagger: 0.15,
          ease: "none",
          scrollTrigger: { trigger: el, start: "top 80%", end: "bottom 55%", scrub: 1 },
        },
      );
    }, el);
    return () => ctx.revert();
  }, []);

  return (
    <div ref={ref} className="relative">
      <div
        className="absolute top-7 right-[8%] left-[8%] hidden h-px bg-line sm:block"
        aria-hidden="true"
      >
        <span data-flow-line className="bg-aurora absolute inset-0 origin-left" />
      </div>
      <ol className="relative grid grid-cols-2 gap-8 sm:grid-cols-6">
        {steps.map((s) => (
          <li key={s.label} className="flex flex-col items-center text-center">
            <span
              data-flow-node
              className="flex h-14 w-14 items-center justify-center rounded-full border border-line bg-surface-raised text-ink"
            >
              <Icon name={s.icon} className="h-5 w-5" />
            </span>
            <span className="mt-3 text-[13.5px] font-medium">{s.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Scroll-highlighted statement (About): words light up from grey to ink as you scroll         */

export function ScrollStatement({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    gsap.registerPlugin(ScrollTrigger);
    const ctx = gsap.context(() => {
      gsap.fromTo(
        "[data-word]",
        { opacity: 0.14 },
        {
          opacity: 1,
          stagger: 0.05,
          ease: "none",
          scrollTrigger: { trigger: el, start: "top 80%", end: "bottom 45%", scrub: 1 },
        },
      );
    }, el);
    return () => ctx.revert();
  }, []);
  const words = text.split(" ");
  return (
    <p ref={ref} className={className}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {words.map((w, i) => (
          <span key={i} data-word className="inline">
            {w}
            {i < words.length - 1 ? " " : ""}
          </span>
        ))}
      </span>
    </p>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Vertical timeline (About roadmap): the line fills as you scroll                              */

export function Timeline({
  items,
}: {
  items: { title: string; body: string; status: "done" | "now" | "next" }[];
}) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    gsap.registerPlugin(ScrollTrigger);
    const ctx = gsap.context(() => {
      gsap.fromTo(
        "[data-timeline-fill]",
        { scaleY: 0 },
        {
          scaleY: 1,
          ease: "none",
          scrollTrigger: { trigger: el, start: "top 70%", end: "bottom 60%", scrub: 1 },
        },
      );
    }, el);
    return () => ctx.revert();
  }, []);
  const chip = {
    done: "bg-success-soft text-success",
    now: "bg-ink text-white",
    next: "border border-line text-subtle",
  } as const;
  const label = { done: "Done", now: "In progress", next: "Next" } as const;
  return (
    <ol ref={ref} className="relative space-y-10 pl-10">
      <span aria-hidden="true" className="absolute top-2 bottom-2 left-[11px] w-px bg-line">
        <span data-timeline-fill className="bg-aurora absolute inset-0 origin-top" />
      </span>
      {items.map((it) => (
        <li key={it.title} className="relative">
          <span
            aria-hidden="true"
            className={cx(
              "absolute top-1 -left-10 flex h-[23px] w-[23px] items-center justify-center rounded-full border-4 border-canvas",
              it.status === "done"
                ? "bg-ink"
                : it.status === "now"
                  ? "bg-white ring-2 ring-ink"
                  : "bg-line-strong",
            )}
          />
          <FadeIn y={10}>
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="text-[19px] font-medium tracking-[-0.02em]">{it.title}</h3>
              <span
                className={cx(
                  "rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                  chip[it.status],
                )}
              >
                {label[it.status]}
              </span>
            </div>
            <p className="mt-2 max-w-xl text-[14.5px] leading-relaxed text-muted">{it.body}</p>
          </FadeIn>
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Statement rows (About beliefs, Security commitments): an aurora accent instead of numbers                                         */

export function StatementRows({ rows }: { rows: { title: string; body: string }[] }) {
  return (
    <Stagger as="ol" className="border-t border-line" stagger={0.08}>
      {rows.map((r) => (
        <FadeItem
          as="li"
          key={r.title}
          className="group grid gap-4 border-b border-line py-8 transition-colors sm:grid-cols-[80px_1fr_1.4fr] sm:gap-8 sm:py-10"
        >
          <span
            aria-hidden="true"
            className="mt-3 block h-[3px] w-8 bg-ink origin-left rounded-full transition-transform duration-500 group-hover:scale-x-[2.2]"
          />
          <h3 className="text-[22px] leading-tight font-medium tracking-[-0.03em]">{r.title}</h3>
          <p className="text-[15px] leading-relaxed text-muted">{r.body}</p>
        </FadeItem>
      ))}
    </Stagger>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Action rows (Contact)                                                                       */

export function ActionRows({
  rows,
}: {
  rows: { icon: IconName; title: string; body: string; href: string; cta: string }[];
}) {
  return (
    <Stagger as="ul" className="divide-y divide-line border-y border-line" stagger={0.1}>
      {rows.map((r) => (
        <FadeItem as="li" key={r.title}>
          <Link href={r.href} className="group flex items-center gap-5 py-6">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line text-ink transition-colors group-hover:border-transparent group-hover:bg-ink group-hover:text-white">
              <Icon name={r.icon} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-medium tracking-[-0.01em]">{r.title}</span>
              <span className="mt-0.5 block text-[13.5px] text-muted">{r.body}</span>
            </span>
            <span className="hidden items-center gap-1.5 text-[13px] font-medium whitespace-nowrap text-ink sm:flex">
              {r.cta}
              <Icon
                name="arrowRight"
                className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1"
              />
            </span>
          </Link>
        </FadeItem>
      ))}
    </Stagger>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Small shared pieces                                                                         */

export function SectionShell({
  children,
  className,
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={cx("scroll-mt-24 py-20 sm:py-28", className)}>
      <Container>{children}</Container>
    </section>
  );
}

/** A chip row of links (e.g. product modules under the Product hero). */
export function ChipLinks({ items }: { items: { href: string; label: string; icon: IconName }[] }) {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {items.map((it, i) => (
        <motion.span
          key={it.href}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: EASE_OUT, delay: 1.3 + i * 0.06 }}
        >
          <Link
            href={it.href}
            className="flex items-center gap-2 rounded-full border border-line bg-surface-raised/80 px-4 py-2 text-[13px] font-medium text-ink/80 transition-colors hover:border-ink hover:text-ink"
          >
            <Icon name={it.icon} className="h-4 w-4 text-subtle" />
            {it.label}
          </Link>
        </motion.span>
      ))}
    </div>
  );
}

/** Bordered capability grid (no cards): icon, title, line of text, hairline dividers. */
export function CapabilityGrid({
  items,
}: {
  items: { icon: IconName; title: string; body: string }[];
}) {
  return (
    <Stagger
      as="ul"
      className="grid border-t border-l border-line sm:grid-cols-2 lg:grid-cols-3"
      stagger={0.06}
    >
      {items.map((c) => (
        <FadeItem
          as="li"
          key={c.title}
          className="group border-r border-b border-line p-7 transition-colors hover:bg-surface-raised/70 sm:p-8"
        >
          <Icon name={c.icon} className="h-5 w-5 text-ink" />
          <h3 className="mt-6 text-[16px] font-medium tracking-[-0.01em]">{c.title}</h3>
          <p className="mt-1.5 text-[14px] leading-relaxed text-muted">{c.body}</p>
        </FadeItem>
      ))}
    </Stagger>
  );
}

/** Dark band for safeguards: deliberate contrast, used once per page at most. */
export function SafeguardBand({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="py-10 sm:py-14">
      <Container>
        <FadeIn y={20}>
          <div className="rounded-[28px] border border-white/90 bg-white/70 px-6 py-10 backdrop-blur-xl sm:px-12 sm:py-14">
            <div className="grid gap-8 lg:grid-cols-[1fr_1.4fr] lg:gap-12">
              <div>
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-ink text-white">
                  <Icon name="shield" className="h-5 w-5" />
                </span>
                <h2 className="mt-6 text-[clamp(1.6rem,2.4vw,2.2rem)] leading-tight font-medium tracking-[-0.03em] text-ink">
                  {title}
                </h2>
              </div>
              <Stagger as="ul" className="grid gap-2 self-center" stagger={0.1}>
                {items.map((it) => (
                  <FadeItem
                    as="li"
                    key={it}
                    className="flex items-start gap-3 rounded-[18px] bg-white/90 px-4 py-3.5 text-[15px] leading-relaxed text-ink"
                  >
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-success-soft text-success">
                      <Icon name="check" className="h-3.5 w-3.5" strokeWidth={2.4} />
                    </span>
                    {it}
                  </FadeItem>
                ))}
              </Stagger>
            </div>
          </div>
        </FadeIn>
      </Container>
    </section>
  );
}

/** Link tiles to related pages. */
export function LinkTiles({
  items,
}: {
  items: { href: string; icon: IconName; title: string; body: string }[];
}) {
  return (
    <Stagger className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" stagger={0.08}>
      {items.map((it) => (
        <FadeItem key={it.href}>
          <Link
            href={it.href}
            className="group flex h-full flex-col rounded-[22px] border border-line bg-surface-raised/80 p-6 transition-colors hover:border-ink"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface text-ink transition-colors group-hover:bg-ink group-hover:text-white">
              <Icon name={it.icon} />
            </span>
            <span className="mt-6 text-[16px] font-medium tracking-[-0.01em]">{it.title}</span>
            <span className="mt-1.5 flex-1 text-[13.5px] leading-relaxed text-muted">
              {it.body}
            </span>
            <span className="mt-5 inline-flex items-center gap-1.5 text-[13px] font-medium">
              Learn more
              <Icon
                name="arrowRight"
                className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1"
              />
            </span>
          </Link>
        </FadeItem>
      ))}
    </Stagger>
  );
}

const LAYERS: { title: string; body: string; icon: IconName; tone: string }[] = [
  {
    title: "API checks",
    body: "Sign-in, membership and role on every request",
    icon: "lock",
    tone: "bg-[linear-gradient(135deg,#fff7ea,#ffeef6)]",
  },
  {
    title: "Workspace-scoped data",
    body: "Every query is bound to one workspace",
    icon: "layers",
    tone: "-mt-3 w-[94%] bg-[linear-gradient(135deg,#f6efff,#eef1ff)]",
  },
  {
    title: "Row-level security",
    body: "The database itself refuses other workspaces' rows",
    icon: "shield",
    tone: "-mt-3 w-[88%] bg-[linear-gradient(135deg,#ecfaf3,#eef3ff)]",
  },
];

/** Security hero visual: three isolation layers; requests pass, cross-tenant ones are stopped. */
export function IsolationLayers() {
  return (
    <div aria-hidden="true" className="relative mx-auto max-w-[460px] py-6 [perspective:1200px]">
      {LAYERS.map((l, i) => (
        <motion.div
          key={l.title}
          initial={{ opacity: 0, y: 30, rotateX: 25 }}
          animate={{ opacity: 1, y: 0, rotateX: 12 }}
          transition={{ duration: 0.9, ease: EASE_OUT, delay: 0.8 + i * 0.15 }}
          className={cx(
            "relative mx-auto flex items-center gap-4 rounded-[20px] border border-white/80 p-5",
            l.tone,
          )}
          style={{ zIndex: 3 - i }}
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-white">
            <Icon name={l.icon} className="h-4 w-4" />
          </span>
          <span>
            <span className="block text-[14px] font-medium">{l.title}</span>
            <span className="block text-[12px] text-muted">{l.body}</span>
          </span>
        </motion.div>
      ))}
      <motion.span
        className="absolute top-0 left-[22%] h-3 w-3 rounded-full bg-success"
        animate={{ y: [0, 250], opacity: [0, 1, 1, 0] }}
        transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut", delay: 1.6 }}
      />
      <motion.span
        className="absolute top-0 right-[18%] flex h-6 items-center gap-1 rounded-full bg-danger px-2 text-[10px] font-medium text-white"
        animate={{ y: [0, 26, 26], opacity: [0, 1, 0] }}
        transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut", delay: 2.2 }}
      >
        <Icon name="close" className="h-3 w-3" strokeWidth={2.4} /> Other workspace
      </motion.span>
    </div>
  );
}

export { ButtonLink };

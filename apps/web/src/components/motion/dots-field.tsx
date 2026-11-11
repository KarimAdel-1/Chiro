"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cx } from "../ui";

/**
 * Interactive dot grid behind a call to action (our own implementation): quiet dots light up in
 * the logo's gradient around the pointer (violet at the centre, yellow at the rim), get nudged by fast movement and spring back; a click sends
 * a shockwave. With no pointer (phones), a soft glow drifts across by itself. The grid keeps a
 * margin inside the card and fades out softly around the content. Canvas-drawn, and only
 * animates while on screen.
 */

type Rgb = [number, number, number];
type Dot = {
  x: number;
  y: number;
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  heat: number;
  /** 0–1: dots shrink as they approach the content, so the gap has a soft edge. */
  scale: number;
};

const BASE: Rgb = [218, 216, 210];
/** The logo's gradient, outer edge of the glow → centre: yellow, pink, magenta, violet. */
const RAMP: Rgb[] = [
  [255, 181, 71],
  [255, 95, 174],
  [192, 60, 232],
  [106, 76, 246],
];

function ramp(t: number): Rgb {
  const x = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x));
  const f = x - i;
  const a = RAMP[i]!;
  const b = RAMP[i + 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

const RADIUS = 140; // glow / push reach (px)
const SPRING = 95; // pull back to rest
const DAMPING = 8.5; // < critical: a little elastic overshoot
const SHOCK_RADIUS = 260;

export function DotsField({
  children,
  className,
  contentClassName,
}: {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const content = contentRef.current;
    const ctx = canvas?.getContext("2d");
    if (!wrap || !canvas || !content || !ctx) return;

    let dots: Dot[] = [];
    let w = 0;
    let h = 0;
    let size = 6;
    const pointer = { x: 0, y: 0, vx: 0, vy: 0, speed: 0, last: 0, active: false, seen: 0 };

    const build = () => {
      const r = wrap.getBoundingClientRect();
      w = r.width;
      h = r.height;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      size = w < 640 ? 7 : 9;
      const gap = w < 640 ? 18 : 23;
      const step = size + gap;
      // Keep clear of the rounded corners: the grid sits inside a margin, centred.
      const inset = w < 640 ? 22 : 34;
      const cols = Math.floor((w - inset * 2 + gap) / step);
      const rows = Math.floor((h - inset * 2 + gap) / step);
      const x0 = (w - (cols * step - gap)) / 2 + size / 2;
      const y0 = (h - (rows * step - gap)) / 2 + size / 2;

      const cr = content.getBoundingClientRect();
      const pad = gap * 0.6;
      const hole = {
        l: cr.left - r.left - pad,
        t: cr.top - r.top - pad,
        r: cr.right - r.left + pad,
        b: cr.bottom - r.top + pad,
      };

      dots = [];
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const x = x0 + col * step;
          const y = y0 + row * step;
          // Distance to the content box; inside it there are no dots.
          const ddx = Math.max(hole.l - x, 0, x - hole.r);
          const ddy = Math.max(hole.t - y, 0, y - hole.b);
          const edge = Math.hypot(ddx, ddy);
          if (edge === 0) continue;
          const scale = Math.min(1, 0.25 + (edge / (step * 2.2)) * 0.75);
          dots.push({ x, y, ox: 0, oy: 0, vx: 0, vy: 0, heat: 0, scale });
        }
      }
    };

    const local = (e: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const onMove = (e: PointerEvent) => {
      const p = local(e);
      const now = performance.now();
      const dt = Math.max(8, now - pointer.last) / 1000;
      if (pointer.active) {
        pointer.vx = (p.x - pointer.x) / dt;
        pointer.vy = (p.y - pointer.y) / dt;
        pointer.speed = Math.min(4000, Math.hypot(pointer.vx, pointer.vy));
      }
      pointer.x = p.x;
      pointer.y = p.y;
      pointer.last = now;
      pointer.seen = now;
      pointer.active = e.pointerType === "mouse" || e.pointerType === "pen";
    };
    const onLeave = () => {
      pointer.active = false;
      pointer.speed = 0;
    };
    const onDown = (e: PointerEvent) => {
      const p = local(e);
      for (const d of dots) {
        const dx = d.x + d.ox - p.x;
        const dy = d.y + d.oy - p.y;
        const dist = Math.hypot(dx, dy) || 1;
        if (dist > SHOCK_RADIUS) continue;
        const f = (1 - dist / SHOCK_RADIUS) * 780;
        d.vx += (dx / dist) * f;
        d.vy += (dy / dist) * f;
        d.heat = Math.max(d.heat, 1 - dist / SHOCK_RADIUS);
      }
    };

    wrap.addEventListener("pointermove", onMove);
    wrap.addEventListener("pointerleave", onLeave);
    wrap.addEventListener("pointerdown", onDown);

    let raf = 0;
    let running = false;
    let prev = performance.now();
    const t0 = prev;

    const frame = (now: number) => {
      const dt = Math.min(0.033, (now - prev) / 1000);
      prev = now;

      // Without a live pointer, a soft "ghost" glow wanders across the card.
      const idle = !pointer.active || now - pointer.seen > 2500;
      const tt = (now - t0) / 1000;
      const gx = idle ? w * (0.5 + 0.42 * Math.sin(tt * 0.45)) : pointer.x;
      const gy = idle ? h * (0.5 + 0.38 * Math.sin(tt * 0.7 + 1.2)) : pointer.y;
      const reach = idle ? RADIUS * 0.85 : RADIUS;
      const strength = idle ? 0.55 : 1;
      const pushing = !idle && pointer.speed > 120;
      pointer.speed *= 0.9; // decays when the mouse stops

      ctx.clearRect(0, 0, w, h);
      for (const d of dots) {
        const dx = d.x + d.ox - gx;
        const dy = d.y + d.oy - gy;
        const dist = Math.hypot(dx, dy) || 1;
        const near = Math.max(0, 1 - dist / reach) * strength;

        if (pushing && near > 0) {
          const k = pointer.speed * 2.6 * near * dt;
          d.vx += (dx / dist) * k + pointer.vx * 0.012 * near;
          d.vy += (dy / dist) * k + pointer.vy * 0.012 * near;
        }
        // Spring back to rest.
        d.vx += (-SPRING * d.ox - DAMPING * d.vx) * dt;
        d.vy += (-SPRING * d.oy - DAMPING * d.vy) * dt;
        d.ox += d.vx * dt;
        d.oy += d.vy * dt;

        // Glow follows the pointer and fades out behind it.
        d.heat = Math.max(near, d.heat - dt * 1.4);

        // Hue runs through the gradient with the glow (violet at the centre, yellow at the rim);
        // the colour comes in quickly so the outer dots read as yellow, not as a pale tint.
        const m = d.heat;
        const hue = ramp(m);
        const mix = Math.min(1, m * 3);
        const r = Math.round(BASE[0] + (hue[0] - BASE[0]) * mix);
        const g = Math.round(BASE[1] + (hue[1] - BASE[1]) * mix);
        const b = Math.round(BASE[2] + (hue[2] - BASE[2]) * mix);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.beginPath();
        ctx.arc(d.x + d.ox, d.y + d.oy, (size / 2) * d.scale * (1 + m * 0.25), 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(frame);
    };

    const start = () => {
      if (running) return;
      running = true;
      prev = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };

    build();
    // Fonts and the text reveal can shift the content box slightly; measure again shortly after.
    const settle = window.setTimeout(build, 900);
    const ro = new ResizeObserver(build);
    ro.observe(wrap);
    const io = new IntersectionObserver(([entry]) => (entry?.isIntersecting ? start() : stop()), {
      rootMargin: "100px",
    });
    io.observe(wrap);

    return () => {
      stop();
      window.clearTimeout(settle);
      ro.disconnect();
      io.disconnect();
      wrap.removeEventListener("pointermove", onMove);
      wrap.removeEventListener("pointerleave", onLeave);
      wrap.removeEventListener("pointerdown", onDown);
    };
  }, []);

  return (
    <div ref={wrapRef} className={cx("relative isolate", className)}>
      <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 -z-10 h-full w-full" />
      <div ref={contentRef} className={contentClassName}>
        {children}
      </div>
    </div>
  );
}

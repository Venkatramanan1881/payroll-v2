"use client";
import { useEffect, useRef } from "react";

const GAP = 14; // px between dots
const DOT = 0.8; // dot radius, px
const REACH = 150; // how far from the cursor dots react, px
const LIFT = 10; // how far the nearest dots rise, px
const GROW = 2.3; // how much bigger the nearest dots get (times)

/**
 * The dot grid behind the sign-in pages and the app, on a canvas. Around the cursor the dots rise and grow into a soft violet bump,
 * then settle back when it moves on. Colours come from the .signin tokens (--dot, --dot-lit, --dot-halo, --dot-shadow),
 * so it follows light and dark and, in the app, the organisation's colour theme. On the sign-in pages put it first
 * inside a `.signin` box; in the app the Shell renders it fixed behind everything (`className="app-dots"`).
 */
export function GlowDots({ className = "glow-dots" }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let dpr = 1;
    let colors = { dot: "", lit: "", halo: "", shadow: "", page: "" };
    let base: CanvasPattern | null = null;
    // Where the cursor is (target) and where the bump is drawn (eased towards it), and how strong it is.
    const aim = { x: -1e4, y: -1e4, on: 0 };
    const now = { x: -1e4, y: -1e4, on: 0 };
    let frame = 0;

    // The tokens may be color-mix() of the theme's colours: let the browser resolve them to plain rgb().
    const probe = document.createElement("i");
    probe.style.display = "none";
    cv.parentElement?.appendChild(probe);
    const pick = (token: string) => {
      probe.style.color = `var(${token})`;
      return getComputedStyle(probe).color;
    };
    const readColors = () => {
      colors = { dot: pick("--dot"), lit: pick("--dot-lit"), halo: pick("--dot-halo"), shadow: pick("--dot-shadow"), page: "" };
      // One tile of the plain grid, repeated: far cheaper than drawing every dot each frame.
      const tile = document.createElement("canvas");
      tile.width = tile.height = Math.round(GAP * dpr);
      const t = tile.getContext("2d")!;
      t.fillStyle = colors.dot;
      t.beginPath();
      t.arc(tile.width / 2, tile.height / 2, DOT * dpr, 0, Math.PI * 2);
      t.fill();
      base = ctx.createPattern(tile, "repeat");
    };

    const draw = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      if (base) {
        ctx.fillStyle = base;
        ctx.fillRect(0, 0, cv.width, cv.height);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (now.on < 0.01) return;
      const { x: cx, y: cy, on } = now;
      // A faint violet halo under the bump.
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, REACH * 1.3);
      g.addColorStop(0, colors.halo);
      g.addColorStop(1, "transparent");
      ctx.globalAlpha = on;
      ctx.fillStyle = g;
      ctx.fillRect(cx - REACH * 1.3, cy - REACH * 1.3, REACH * 2.6, REACH * 2.6);
      ctx.globalAlpha = 1;
      // The dots in reach: hide the flat one, draw it raised (up and slightly outwards), bigger and violet.
      const x0 = Math.floor((cx - REACH) / GAP), x1 = Math.ceil((cx + REACH) / GAP);
      const y0 = Math.floor((cy - REACH) / GAP), y1 = Math.ceil((cy + REACH) / GAP);
      const raised: [number, number, number, number, number][] = [];
      // Clear the flat dots that rise, whatever is behind the canvas (page colour or the theme's glows).
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "#000";
      for (let i = x0; i <= x1; i++) {
        for (let j = y0; j <= y1; j++) {
          const px = i * GAP + GAP / 2, py = j * GAP + GAP / 2;
          const dx = px - cx, dy = py - cy;
          const d = Math.hypot(dx, dy);
          if (d >= REACH) continue;
          const t = 1 - d / REACH;
          const e = t * t * (3 - 2 * t) * on; // smooth bump, 0 at the edge, 1 under the cursor
          ctx.beginPath();
          ctx.arc(px, py, DOT + 0.7, 0, Math.PI * 2);
          ctx.fill();
          const push = still ? 0 : e * 3; // spread outwards a little, like a lens
          const lift = still ? 0 : e * LIFT;
          raised.push([px + (d ? (dx / d) * push : 0), py + (d ? (dy / d) * push : 0) - lift, DOT * (1 + (still ? 0.6 : GROW) * e), e, lift]);
        }
      }
      ctx.globalCompositeOperation = "source-over";
      // Farthest first, so the highest dots sit on top.
      raised.sort((a, b) => a[3] - b[3]);
      // A raised dot casts a soft violet shadow below it, so it reads as floating above the page.
      ctx.shadowColor = colors.shadow;
      for (const [x, y, r, e, lift] of raised) {
        ctx.globalAlpha = 0.35 + 0.65 * e;
        ctx.fillStyle = e > 0.08 ? colors.lit : colors.dot;
        ctx.shadowBlur = 8 * e;
        ctx.shadowOffsetY = lift * 0.55;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = ctx.shadowOffsetY = 0;
      ctx.globalAlpha = 1;
    };

    // Ease the bump towards the cursor; stop animating once it has settled.
    const tick = () => {
      frame = 0;
      const k = still ? 1 : 0.2;
      now.x += (aim.x - now.x) * k;
      now.y += (aim.y - now.y) * k;
      now.on += (aim.on - now.on) * (still ? 1 : 0.12);
      draw();
      if (Math.abs(aim.x - now.x) > 0.3 || Math.abs(aim.y - now.y) > 0.3 || Math.abs(aim.on - now.on) > 0.005) frame = requestAnimationFrame(tick);
    };
    const kick = () => { if (!frame) frame = requestAnimationFrame(tick); };

    const resize = () => {
      const r = cv.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.round(r.width * dpr);
      cv.height = Math.round(r.height * dpr);
      readColors();
      draw();
    };

    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const r = cv.getBoundingClientRect();
      aim.x = e.clientX - r.left;
      aim.y = e.clientY - r.top;
      // Jump straight to the cursor when the bump was hidden, instead of sliding in from far away.
      if (now.on < 0.01) { now.x = aim.x; now.y = aim.y; }
      aim.on = 1;
      kick();
    };
    const leave = () => { aim.on = 0; kick(); };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(cv);
    // Light/dark flips change the colours.
    const mo = new MutationObserver(() => { readColors(); draw(); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
    window.addEventListener("pointermove", move, { passive: true });
    document.documentElement.addEventListener("pointerleave", leave);
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      if (frame) cancelAnimationFrame(frame);
      probe.remove();
    };
  }, []);
  return <canvas ref={ref} className={className} aria-hidden />;
}

"use client";
/**
 * Segmented tabs: a rounded track whose highlight slides to the selected tab. Our own component.
 * Items with an href are links (the top bar's pages); otherwise buttons in a tablist (in-page tabs).
 */
import Link from "next/link";
import { useCallback, useLayoutEffect, useRef, useState, type ComponentProps } from "react";

export type SegItem = string | { label: string; href?: string };

type Props = Omit<ComponentProps<"nav">, "onChange"> & {
  items: SegItem[];
  value: number;
  onChange?: (index: number) => void;
  /** Buttons with tab roles instead of links. */
  tablist?: boolean;
};

export function SegTabs({ items, value, onChange, tablist, className, ...nav }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  // No slide on the first placement, only when the selection moves.
  const [ready, setReady] = useState(false);

  const place = useCallback(() => {
    const el = track.current?.querySelectorAll<HTMLElement>("[data-seg]")[value];
    if (el) setThumb({ x: el.offsetLeft, w: el.offsetWidth });
  }, [value]);

  useLayoutEffect(() => {
    place();
    const t = track.current;
    if (!t || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(place);
    ro.observe(t);
    return () => ro.disconnect();
  }, [place, items.length]);
  useLayoutEffect(() => {
    if (thumb && !ready) requestAnimationFrame(() => setReady(true));
  }, [thumb, ready]);

  const keys = (e: React.KeyboardEvent) => {
    if (!tablist || !onChange) return;
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (value + step + items.length) % items.length;
    onChange(next);
    track.current?.querySelectorAll<HTMLElement>("[data-seg]")[next]?.focus();
  };

  return (
    <nav className={`seg${className ? ` ${className}` : ""}`} {...nav}>
      <div ref={track} className="seg-track" role={tablist ? "tablist" : undefined} onKeyDown={keys}>
        {thumb && <span aria-hidden className={`seg-thumb${ready ? " moves" : ""}`} style={{ transform: `translateX(${thumb.x}px)`, width: thumb.w }} />}
        {items.map((it, i) => {
          const { label, href } = typeof it === "string" ? { label: it, href: undefined } : it;
          const on = i === value;
          return href && !tablist ? (
            <Link key={href} href={href} data-seg data-active={on} aria-current={on ? "page" : undefined} className="seg-item">
              {label}
            </Link>
          ) : (
            <button key={label} type="button" data-seg data-active={on} role={tablist ? "tab" : undefined} aria-selected={tablist ? on : undefined}
              tabIndex={tablist && !on ? -1 : 0} className="seg-item" onClick={() => onChange?.(i)}>
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

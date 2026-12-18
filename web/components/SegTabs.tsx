"use client";
/**
 * Gooey tabs: each tab is its own rounded tile, and the selected one is filled by an accent-coloured drop.
 * When the selection moves, a fast "lead" drop and a slower "trail" drop travel together under an SVG
 * blur + alpha-threshold filter, so the colour stretches across like liquid and snaps into the new tab.
 * Our own component. Items with an href are links (the top bar's pages); otherwise buttons in a tablist.
 */
import Link from "next/link";
import { useCallback, useId, useLayoutEffect, useRef, useState, type ComponentProps } from "react";

export type SegItem = string | { label: string; href?: string };

type Props = Omit<ComponentProps<"nav">, "onChange"> & {
  items: SegItem[];
  value: number;
  onChange?: (index: number) => void;
  /** Buttons with tab roles instead of links. */
  tablist?: boolean;
};

type Box = { x: number; w: number };

export function SegTabs({ items, value, onChange, tablist, className, ...nav }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const filter = `goo${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [boxes, setBoxes] = useState<Box[]>([]);
  // No travel on the first placement, only when the selection moves.
  const [ready, setReady] = useState(false);

  const place = useCallback(() => {
    const els = track.current?.querySelectorAll<HTMLElement>("[data-seg]");
    if (els) setBoxes([...els].map((el) => ({ x: el.offsetLeft, w: el.offsetWidth })));
  }, []);

  useLayoutEffect(() => {
    place();
    const t = track.current;
    if (!t || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(place);
    ro.observe(t);
    return () => ro.disconnect();
  }, [place, items.length]);
  useLayoutEffect(() => {
    if (boxes.length && !ready) requestAnimationFrame(() => setReady(true));
  }, [boxes.length, ready]);

  const keys = (e: React.KeyboardEvent) => {
    if (!tablist || !onChange) return;
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (value + step + items.length) % items.length;
    onChange(next);
    track.current?.querySelectorAll<HTMLElement>("[data-seg]")[next]?.focus();
  };

  const on = boxes[value];
  const drop = on && { transform: `translateX(${on.x}px)`, width: on.w };

  return (
    <nav className={`goo${className ? ` ${className}` : ""}`} {...nav}>
      <div ref={track} className="goo-track" role={tablist ? "tablist" : undefined} onKeyDown={keys}>
        <svg aria-hidden className="goo-defs" width="0" height="0">
          <filter id={filter}>
            <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blur" />
            {/* Sharpen the blurred edge back to a solid shape; the neck between the two drops survives. */}
            <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" />
          </filter>
        </svg>
        {boxes.map((b, i) => (
          <span key={i} aria-hidden className="goo-tile" style={{ transform: `translateX(${b.x}px)`, width: b.w }} />
        ))}
        {drop && (
          <span aria-hidden className={`goo-drops${ready ? " moves" : ""}`} style={{ filter: `url(#${filter})` }}>
            <span className="goo-drop lead" style={drop} />
            <span className="goo-drop trail" style={drop} />
          </span>
        )}
        {items.map((it, i) => {
          const { label, href } = typeof it === "string" ? { label: it, href: undefined } : it;
          const active = i === value;
          return href && !tablist ? (
            <Link key={href} href={href} data-seg data-active={active} aria-current={active ? "page" : undefined} className="goo-item">
              {label}
            </Link>
          ) : (
            <button key={label} type="button" data-seg data-active={active} role={tablist ? "tab" : undefined} aria-selected={tablist ? active : undefined}
              tabIndex={tablist && !active ? -1 : 0} className="goo-item" onClick={() => onChange?.(i)}>
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

"use client";
/*
 * Gooey nav — from Rare UI (https://www.rareui.com/components/gooeynav), by Swami Malode.
 * Copyright (c) Rare UI. MIT License with the Commons Clause and an attribution requirement:
 * credit Rare UI with a visible link to rareui.com (see Settings → Appearance). Do not remove this notice.
 *
 * Changes for PayLedger: Tailwind classes swapped for plain CSS (app/globals.css, .gooey-*), colours from the
 * theme's CSS variables, and an optional per-item key so it can drive the app's Tabs.
 */
import { useEffect, useId, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion, useSpring, useTransform } from "motion/react";

// the duration picker's spring, damped so nothing overshoots
const SPRING = { type: "spring", stiffness: 200, damping: 28, mass: 1 } as const;
// the neck has thinned to nothing by the time the gap is this far open
const NECK_BREAK = 0.22;
// nominal viewBox height; the svg stretches to whatever the tile actually is
const NECK_H = 100;

const SIZES = {
  xs: { radius: 8, separation: 14 },
  sm: { radius: 10, separation: 16 },
  md: { radius: 12, separation: 20 },
  lg: { radius: 14, separation: 24 },
} as const;

export type GooeyNavSize = keyof typeof SIZES;
type NavItem = { label: string; href?: string; icon?: ReactNode };
export type GooeyNavItem = string | NavItem;
const toItem = (item: GooeyNavItem): NavItem => (typeof item === "string" ? { label: item } : item);

export type GooeyNavProps = Omit<ComponentProps<"nav">, "onChange"> & {
  items: GooeyNavItem[];
  value?: number;
  defaultValue?: number;
  onChange?: (index: number) => void;
  size?: GooeyNavSize;
  activeColor?: string;
  activeLabelColor?: string;
  separation?: number;
  radius?: number;
  /** role="tablist" with role="tab" buttons, for in-page tabs. */
  tablist?: boolean;
};

// two concave curves pinching toward the middle, drawn in the gap the tiles leave
function neckPath(gap: number, span: number) {
  if (!Number.isFinite(gap) || !Number.isFinite(span) || gap <= 0 || span <= 0) return "";
  const waist = NECK_H * (1 - gap / (span * NECK_BREAK));
  if (waist <= 0) return "";
  const start = span - gap;
  const mid = start + gap / 2;
  return `M${start} 0 Q${mid} ${NECK_H - waist} ${span} 0 L${span} ${NECK_H} Q${mid} ${waist} ${start} ${NECK_H} Z`;
}

function Segment({ gap, span, hasSeam, leftFill, rightFill, reduced, radii, active, style, children }: {
  gap: number; span: number; hasSeam: boolean; leftFill: string; rightFill: string; reduced: boolean;
  radii: Record<string, number>; active: boolean; style?: CSSProperties; children: ReactNode;
}) {
  const marginLeft = useSpring(gap, SPRING);
  const gradientId = `gooey-neck-${useId().replace(/:/g, "")}`;
  useEffect(() => {
    if (reduced) marginLeft.jump(gap);
    else marginLeft.set(gap);
  }, [gap, marginLeft, reduced]);
  const d = useTransform(marginLeft, (g) => neckPath(g, span));

  return (
    <motion.li data-slot="gooey-nav-segment" className={`gooey-seg${active ? " on" : ""}`} style={{ ...style, marginLeft }}
      initial={false} animate={radii} transition={reduced ? { duration: 0 } : SPRING}>
      {hasSeam && (
        <svg aria-hidden width={span} viewBox={`0 0 ${span} ${NECK_H}`} preserveAspectRatio="none" className="gooey-neck">
          <defs>
            <linearGradient id={gradientId} x1="0" x2="1">
              {/* style, not the stopColor attribute, so CSS variables work */}
              <stop offset="0" style={{ stopColor: leftFill }} />
              <stop offset="1" style={{ stopColor: rightFill }} />
            </linearGradient>
          </defs>
          <motion.path d={d} fill={`url(#${gradientId})`} />
        </svg>
      )}
      {children}
    </motion.li>
  );
}

export function GooeyNav({
  items, value, defaultValue = 0, onChange, size = "md",
  activeColor = "var(--tab-on-bg)", activeLabelColor = "var(--tab-on-fg)",
  separation, radius, className, tablist, ...props
}: GooeyNavProps) {
  const pathname = usePathname();
  const reduced = useReducedMotion() ?? false;
  const routeIndex = items.findIndex((item) => toItem(item).href === pathname);
  const [uncontrolled, setUncontrolled] = useState(() => (routeIndex === -1 ? defaultValue : routeIndex));
  const [seenRoute, setSeenRoute] = useState(routeIndex);
  // in render, not an effect: an effect here cascades renders
  if (routeIndex !== seenRoute) {
    setSeenRoute(routeIndex);
    if (routeIndex !== -1 && value === undefined) setUncontrolled(routeIndex);
  }

  const active = value ?? uncontrolled;
  const span = separation ?? SIZES[size].separation;
  const corner = radius ?? SIZES[size].radius;
  const open = (seam: number) => seam === 0 || seam === items.length || seam - 1 === active || seam === active;
  // unselected tiles are the bar colour (.gooey-seg sets color to it, so currentColor works in the neck)
  const fill = (i: number) => (i === active ? activeColor : "currentColor");

  return (
    <nav data-slot="gooey-nav" className={`gooey gooey-${size}${className ? ` ${className}` : ""}`} {...props}>
      <ul role={tablist ? "tablist" : undefined}>
        {items.map((item, i) => {
          const it = toItem(item);
          const isActive = i === active;
          const select = () => {
            if (value === undefined) setUncontrolled(i);
            onChange?.(i);
          };
          const common = {
            "data-active": isActive,
            className: "gooey-item",
            style: isActive ? { color: activeLabelColor } : undefined,
            onClick: select,
          };
          return (
            <Segment key={`${i}-${it.label}`}
              // closed seams pull in a pixel so no hairline shows through
              gap={i === 0 ? 0 : open(i) ? span : -1} span={span} hasSeam={i > 0}
              leftFill={fill(i - 1)} rightFill={fill(i)} reduced={reduced} active={isActive}
              radii={{
                borderTopLeftRadius: open(i) ? corner : 0,
                borderBottomLeftRadius: open(i) ? corner : 0,
                borderTopRightRadius: open(i + 1) ? corner : 0,
                borderBottomRightRadius: open(i + 1) ? corner : 0,
              }}
              style={{ backgroundColor: isActive ? activeColor : undefined }}>
              {it.href ? (
                <Link href={it.href} aria-current={isActive ? "page" : undefined} {...common}>{it.icon}{it.label}</Link>
              ) : (
                <button type="button" role={tablist ? "tab" : undefined} aria-selected={tablist ? isActive : undefined}
                  aria-current={!tablist && isActive ? true : undefined} {...common}>{it.icon}{it.label}</button>
              )}
            </Segment>
          );
        })}
      </ul>
    </nav>
  );
}

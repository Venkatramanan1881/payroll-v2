"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./ui";

/** Dates are YYYY-MM-DD strings in the browser's zone. */
const iso = (d: Date) => d.toLocaleDateString("en-CA");
const parse = (s: string) => new Date(s + "T00:00:00");
const shift = (s: string, n: number) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const show = (s: string) => parse(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
const DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function presets(today: string): [string, string, string][] {
  const t = parse(today);
  const first = iso(new Date(t.getFullYear(), t.getMonth(), 1));
  const lastFirst = iso(new Date(t.getFullYear(), t.getMonth() - 1, 1));
  const lastEnd = iso(new Date(t.getFullYear(), t.getMonth(), 0));
  return [
    ["Today", today, today],
    ["Yesterday", shift(today, -1), shift(today, -1)],
    ["Last 7 Days", shift(today, -6), today],
    ["Last 14 Days", shift(today, -13), today],
    ["Last 30 Days", shift(today, -29), today],
    ["This Month", first, today],
    ["Last Month", lastFirst, lastEnd],
  ];
}

/** One month's grid: leading blanks, then each day. */
function Month({ year, month, from, to, hover, max, onPick, onHover }: {
  year: number; month: number; from: string; to: string | null; hover: string | null; max: string;
  onPick: (d: string) => void; onHover: (d: string | null) => void;
}) {
  const start = new Date(year, month, 1);
  const days = new Date(year, month + 1, 0).getDate();
  const end = to ?? (hover && hover >= from ? hover : from);
  const cells: (string | null)[] = [...Array(start.getDay()).fill(null), ...Array.from({ length: days }, (_, i) => iso(new Date(year, month, i + 1)))];
  return (
    <div className="dr-month">
      <div className="dr-title">{start.toLocaleDateString("en-GB", { month: "short", year: "numeric" })}</div>
      <div className="dr-grid">
        {DOW.map((d) => <span key={d} className="dr-dow">{d}</span>)}
        {cells.map((d, i) =>
          d ? (
            <button key={d} type="button" disabled={d > max} onClick={() => onPick(d)} onMouseEnter={() => onHover(d)}
              className={`dr-day${d === from || d === end ? " edge" : ""}${d > from && d < end ? " in" : ""}${d === max ? " today" : ""}`}>
              {Number(d.slice(8))}
            </button>
          ) : <span key={`b${i}`} />,
        )}
      </div>
    </div>
  );
}

/**
 * Date range picker: presets on the left, two months on the right; future dates are off.
 * The first click picks the start, the second the end (either order), then it closes.
 */
export function DateRange({ from, to, onChange, max, limit = 62 }: { from: string; to: string; onChange: (from: string, to: string) => void; max: string; limit?: number }) {
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  // The right-hand month: the end date's month, never past this month.
  const [view, setView] = useState(() => parse(to));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);

  const toggle = () => { setStart(null); setHover(null); setView(parse(to)); setOpen(!open); };
  const done = (a: string, b: string) => { onChange(a, b); setStart(null); setOpen(false); };
  const pick = (d: string) => {
    if (!start) return setStart(d);
    const [a, b] = d < start ? [d, start] : [start, d];
    done(a, b);
  };
  const right = new Date(view.getFullYear(), view.getMonth(), 1);
  const left = new Date(right.getFullYear(), right.getMonth() - 1, 1);
  const atMax = right >= new Date(parse(max).getFullYear(), parse(max).getMonth(), 1);
  const move = (n: number) => setView(new Date(right.getFullYear(), right.getMonth() + n, 1));
  const shownFrom = start ?? from;
  const shownTo = start ? null : to;
  const span = start && hover ? Math.abs((parse(hover).getTime() - parse(start).getTime()) / 864e5) + 1 : 0;

  return (
    <div className="dr" ref={box}>
      <button type="button" className="dr-input" onClick={toggle} aria-haspopup="dialog" aria-expanded={open}>
        <span>{show(from)}</span><span className="muted">→</span><span>{show(to)}</span>
        <Icon name="calendar_month" />
      </button>
      {open && (
        <div className="dr-pop card" role="dialog" aria-label="Choose dates">
          <div className="dr-presets">
            {presets(max).map(([l, a, b]) => (
              <button key={l} type="button" className={a === from && b === to ? "on" : ""} onClick={() => done(a, b)}>{l}</button>
            ))}
          </div>
          <div className="dr-cal">
            <div className="dr-nav">
              <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => move(-1)}><Icon name="chevron_left" /></button>
              <span className="muted small">{start ? (span > limit ? `At most ${limit} days` : "Pick the end date") : "Pick the start date"}</span>
              <button type="button" className="icon-btn" aria-label="Next month" disabled={atMax} onClick={() => move(1)}><Icon name="chevron_right" /></button>
            </div>
            <div className="dr-months" onMouseLeave={() => setHover(null)}>
              {[left, right].map((m) => (
                <Month key={m.getMonth()} year={m.getFullYear()} month={m.getMonth()} from={shownFrom} to={shownTo} hover={hover}
                  max={start ? (shift(start, limit - 1) < max ? shift(start, limit - 1) : max) : max} onPick={pick} onHover={setHover} />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

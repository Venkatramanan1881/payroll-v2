"use client";
/**
 * Date, time and month fields drawn in the theme (they replace the browser's <input type="date|time|month">, whose
 * pop-up calendar and highlighted parts can't be styled). Each is a text box you can type into, with a pop-up picker.
 * Values are the same strings the browser fields give: date "YYYY-MM-DD", time "HH:MM" (24-hour), month "YYYY-MM";
 * onChange gets { target: { value } }, so `onChange={(e) => set(e.target.value)}` works unchanged.
 */
import { CSSProperties, KeyboardEvent, ReactNode, useEffect, useRef, useState } from "react";
import { Float, Icon } from "@/components/ui";

type ValueEvent = { target: { value: string } };
type Props = {
  value?: string;
  defaultValue?: string;
  onChange?: (e: ValueEvent) => void;
  onBlur?: (e: ValueEvent) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  name?: string;
  className?: string;
  title?: string;
  placeholder?: string;
  autoFocus?: boolean;
  style?: CSSProperties;
  "aria-label"?: string;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const todayIso = () => {
  const t = new Date();
  return iso(t.getFullYear(), t.getMonth(), t.getDate());
};

/** "2026-12-08" → "08-12-2026"; anything else → "". */
function showDate(v: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
}
/** Typed date → "YYYY-MM-DD", or null. Takes 8-12-2026, 8/12/26, 08.12.2026 or 08122026. */
function parseDate(t: string): string | null {
  const s = t.trim();
  let m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})$/.exec(s);
  if (!m && /^\d{8}$/.test(s)) m = [s, s.slice(0, 2), s.slice(2, 4), s.slice(4)] as unknown as RegExpExecArray;
  if (!m) return null;
  const d = +m[1], mo = +m[2];
  let y = +m[3];
  if (m[3].length === 2) y += y < 70 ? 2000 : 1900;
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? iso(y, mo - 1, d) : null;
}
/** "21:30" → "09:30 pm". */
function showTime(v: string) {
  const m = /^(\d{2}):(\d{2})/.exec(v);
  if (!m) return "";
  const h = +m[1];
  return `${pad(h % 12 || 12)}:${m[2]} ${h < 12 ? "am" : "pm"}`;
}
/** Typed time → "HH:MM", or null. Takes 9:30, 0930, 930, 9.30 pm, 21:30, 9pm. */
function parseTime(t: string): string | null {
  const s = t.trim().toLowerCase().replace(/\s+/g, "");
  const m = /^(\d{1,2})(?:[:.]?(\d{2}))?(am|pm|a|p)?$/.exec(s);
  if (!m) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  const ap = m[3]?.[0];
  if (min > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ap === "p" ? 12 : 0);
  } else if (h > 23) return null;
  return `${pad(h)}:${pad(min)}`;
}
const inRange = (v: string, min?: string, max?: string) => (!min || v >= min) && (!max || v <= max);

/** The field, its icon button and the pop-up, placed under (or over) the field so modals and tables never clip it. */
function Shell({
  props, text, setText, commit, icon, label, open, setOpen, children, readOnly,
}: {
  props: Props; text: string; setText: (t: string) => void; commit: () => string; icon: string; label: string;
  open: boolean; setOpen: (o: boolean) => void; children: ReactNode; readOnly?: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean }>();
  const place = () => {
    const r = wrap.current?.getBoundingClientRect();
    if (!r) return;
    const up = r.bottom + 340 > window.innerHeight && r.top > 340;
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - 300)), top: up ? r.top - 6 : r.bottom + 6, up });
  };
  const show = () => {
    if (props.disabled) return;
    place();
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && setOpen(false);
    const scroll = (e: Event) => !(e.target instanceof Node && (wrap.current?.contains(e.target) || pop.current?.contains(e.target))) && setOpen(false);
    document.addEventListener("mousedown", down);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", place);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <div ref={wrap} className={`dt${open ? " open" : ""}${props.disabled ? " off" : ""}${props.className ? " " + props.className : ""}`} style={props.style} title={props.title}>
      <input
        ref={input}
        id={props.id}
        name={props.name}
        value={text}
        readOnly={readOnly}
        disabled={props.disabled}
        required={props.required}
        autoFocus={props.autoFocus}
        placeholder={props.placeholder ?? label}
        aria-label={props["aria-label"]}
        autoComplete="off"
        inputMode={readOnly ? "none" : "numeric"}
        onChange={(e) => setText(e.target.value)}
        onClick={() => readOnly && (open ? setOpen(false) : show())}
        onBlur={(e) => {
          // Leaving for the pop-up is not leaving the field.
          if (e.relatedTarget instanceof Node && wrap.current?.contains(e.relatedTarget)) return;
          const v = commit();
          props.onBlur?.({ target: { value: v } });
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || (readOnly && (e.key === "Enter" || e.key === " "))) {
            e.preventDefault();
            show();
          } else if (e.key === "Escape" && open) {
            // Close only the picker, not the panel or modal around it.
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            return;
          } else if (e.key === "Enter") {
            commit();
            setOpen(false);
          }
          props.onKeyDown?.(e);
        }}
      />
      <button type="button" className="dt-icon" tabIndex={-1} disabled={props.disabled} aria-label={`Open the ${icon === "schedule" ? "time" : "calendar"} picker`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.preventDefault();
          if (open) setOpen(false);
          else {
            show();
            input.current?.focus();
          }
        }}>
        <Icon name={icon} />
      </button>
      {open && pos && (
        // mousedown kept off the field, so it keeps focus; clicks kept off the <label> the field may sit in.
        <Float near={wrap}>
        <div ref={pop} className={`dd-pop dt-pop${pos.up ? " up" : ""}`} style={{ left: pos.left, top: pos.top }} onMouseDown={(e) => e.preventDefault()} onClick={(e) => e.preventDefault()}>
          {children}
        </div>
        </Float>
      )}
    </div>
  );
}

/** Keeps the shown text in step with the value, and the value (controlled or not) in one place. */
function useValue(p: Props, show: (v: string) => string) {
  const [own, setOwn] = useState(p.defaultValue ?? "");
  const value = p.value !== undefined ? p.value : own;
  const [text, setText] = useState(show(value));
  useEffect(() => setText(show(value)), [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const emit = (v: string) => {
    if (p.value === undefined) setOwn(v);
    setText(show(v));
    if (v !== value) p.onChange?.({ target: { value: v } });
  };
  return { value, text, setText, emit };
}

export function DateInput(p: Props) {
  const { value, text, setText, emit } = useValue(p, showDate);
  const [open, setOpen] = useState(false);
  const base = value || (p.max && p.max < todayIso() ? p.max : p.min && p.min > todayIso() ? p.min : todayIso());
  const [view, setView] = useState({ y: +base.slice(0, 4), m: +base.slice(5, 7) - 1, months: false });
  useEffect(() => {
    if (open) setView({ y: +base.slice(0, 4), m: +base.slice(5, 7) - 1, months: false });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = () => {
    if (!text.trim()) {
      emit("");
      return "";
    }
    const v = parseDate(text);
    if (v && inRange(v, p.min, p.max)) {
      emit(v);
      return v;
    }
    setText(showDate(value));
    return value;
  };
  const type = (t: string) => {
    setText(t);
    const v = /^\d{1,2}[-/. ]\d{1,2}[-/. ]\d{4}$|^\d{8}$/.test(t.trim()) ? parseDate(t) : null;
    if (v && inRange(v, p.min, p.max)) {
      if (v !== value) p.onChange?.({ target: { value: v } });
      setView({ y: +v.slice(0, 4), m: +v.slice(5, 7) - 1, months: false });
    }
  };
  const pick = (v: string) => {
    emit(v);
    setOpen(false);
  };
  const step = (n: number) => setView((x) => (x.months ? { ...x, y: x.y + n } : { ...x, y: x.y + Math.floor((x.m + n) / 12), m: (x.m + n + 12) % 12 }));

  // Six weeks from the Monday on or before the 1st.
  const first = new Date(view.y, view.m, 1);
  const lead = (first.getDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, i) => new Date(view.y, view.m, 1 - lead + i));
  const today = todayIso();

  return (
    <Shell props={p} text={text} setText={type} commit={commit} icon="calendar_today" label="dd-mm-yyyy" open={open} setOpen={setOpen}>
      <div className="dt-head">
        <button type="button" className="btn icon" aria-label={view.months ? "Previous year" : "Previous month"} onClick={() => step(-1)}><Icon name="chevron_left" /></button>
        <button type="button" className="dt-title" onClick={() => setView((x) => ({ ...x, months: !x.months }))}>
          {view.months ? view.y : `${MONTHS[view.m]} ${view.y}`}
          <Icon name={view.months ? "expand_less" : "expand_more"} />
        </button>
        <button type="button" className="btn icon" aria-label={view.months ? "Next year" : "Next month"} onClick={() => step(1)}><Icon name="chevron_right" /></button>
      </div>
      {view.months ? (
        <div className="dt-months">
          {MONTHS.map((name, m) => (
            <button key={name} type="button" className={`dt-cell${value.slice(0, 7) === `${view.y}-${pad(m + 1)}` ? " on" : ""}`} onClick={() => setView({ y: view.y, m, months: false })}>
              {name.slice(0, 3)}
            </button>
          ))}
        </div>
      ) : (
        <div className="dt-days">
          {DAYS.map((d) => <span key={d} className="dt-dow">{d}</span>)}
          {cells.map((c) => {
            const v = iso(c.getFullYear(), c.getMonth(), c.getDate());
            const ok = inRange(v, p.min, p.max);
            return (
              <button key={v} type="button" disabled={!ok}
                className={`dt-cell${c.getMonth() !== view.m ? " out" : ""}${v === value ? " on" : ""}${v === today ? " now" : ""}`}
                onClick={() => pick(v)}>
                {c.getDate()}
              </button>
            );
          })}
        </div>
      )}
      <div className="dt-foot">
        {!p.required && value ? <button type="button" className="btn link" onClick={() => pick("")}>Clear</button> : <span />}
        {inRange(today, p.min, p.max) && <button type="button" className="btn link" onClick={() => pick(today)}>Today</button>}
      </div>
    </Shell>
  );
}

export function TimeInput(p: Props) {
  const { value, text, setText, emit } = useValue(p, showTime);
  const [open, setOpen] = useState(false);
  const hours = useRef<HTMLDivElement>(null);
  const mins = useRef<HTMLDivElement>(null);
  const h24 = value ? +value.slice(0, 2) : -1;
  const mm = value ? +value.slice(3, 5) : -1;
  const pm = h24 >= 12;
  const minutes = Array.from({ length: 12 }, (_, i) => i * 5);
  if (mm >= 0 && mm % 5) minutes.splice(Math.ceil(mm / 5), 0, mm);
  useEffect(() => {
    if (!open) return;
    // Scroll only the column (scrollIntoView would also scroll the page, which closes the picker).
    for (const col of [hours.current, mins.current]) {
      const on = col?.querySelector<HTMLElement>(".on");
      if (col && on) col.scrollTop = on.offsetTop - col.offsetTop - col.clientHeight / 2 + on.offsetHeight / 2;
    }
  }, [open]);

  const commit = () => {
    if (!text.trim()) {
      emit("");
      return "";
    }
    const v = parseTime(text);
    if (v) {
      emit(v);
      return v;
    }
    setText(showTime(value));
    return value;
  };
  const set = (h: number, m: number) => emit(`${pad(h)}:${pad(m)}`);
  const base = h24 < 0 ? { h: 9, m: 0 } : { h: h24, m: mm };

  return (
    <Shell props={p} text={text} setText={setText} commit={commit} icon="schedule" label="--:-- am" open={open} setOpen={setOpen}>
      <div className="dt-time">
        <div ref={hours} className="dt-col" aria-label="Hour">
          {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => {
            const on = h24 >= 0 && (h24 % 12 || 12) === h;
            return <button key={h} type="button" className={`dt-cell${on ? " on" : ""}`} onClick={() => set((h % 12) + (h24 >= 0 ? (pm ? 12 : 0) : base.h >= 12 ? 12 : 0), base.m)}>{pad(h)}</button>;
          })}
        </div>
        <div ref={mins} className="dt-col" aria-label="Minute">
          {minutes.map((m) => <button key={m} type="button" className={`dt-cell${m === mm ? " on" : ""}`} onClick={() => set(base.h, m)}>{pad(m)}</button>)}
        </div>
        <div className="dt-col ampm">
          <button type="button" className={`dt-cell${h24 >= 0 && !pm ? " on" : ""}`} onClick={() => set(base.h % 12, base.m)}>am</button>
          <button type="button" className={`dt-cell${pm ? " on" : ""}`} onClick={() => set((base.h % 12) + 12, base.m)}>pm</button>
        </div>
      </div>
      <div className="dt-foot">
        {!p.required && value ? <button type="button" className="btn link" onClick={() => { emit(""); setOpen(false); }}>Clear</button> : <span />}
        <button type="button" className="btn link" onClick={() => setOpen(false)}>Done</button>
      </div>
    </Shell>
  );
}

export function MonthInput(p: Props) {
  const show = (v: string) => (/^\d{4}-\d{2}$/.test(v) ? `${MONTHS[+v.slice(5) - 1]} ${v.slice(0, 4)}` : "");
  const { value, text, setText, emit } = useValue(p, show);
  const [open, setOpen] = useState(false);
  const base = value || todayIso().slice(0, 7);
  const [y, setY] = useState(+base.slice(0, 4));
  useEffect(() => {
    if (open) setY(+base.slice(0, 4));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Shell props={p} text={text} setText={setText} commit={() => value} icon="calendar_month" label="Month" open={open} setOpen={setOpen} readOnly>
      <div className="dt-head">
        <button type="button" className="btn icon" aria-label="Previous year" onClick={() => setY(y - 1)}><Icon name="chevron_left" /></button>
        <span className="dt-title">{y}</span>
        <button type="button" className="btn icon" aria-label="Next year" onClick={() => setY(y + 1)}><Icon name="chevron_right" /></button>
      </div>
      <div className="dt-months">
        {MONTHS.map((name, m) => {
          const v = `${y}-${pad(m + 1)}`;
          return (
            <button key={name} type="button" disabled={!inRange(v, p.min, p.max)} className={`dt-cell${v === value ? " on" : ""}${v === todayIso().slice(0, 7) ? " now" : ""}`}
              onClick={() => { emit(v); setOpen(false); }}>
              {name.slice(0, 3)}
            </button>
          );
        })}
      </div>
    </Shell>
  );
}

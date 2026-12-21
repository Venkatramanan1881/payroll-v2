"use client";
import { MouseEvent as ReactMouseEvent, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { ApiError } from "@/lib/api";
import type { Help } from "@/lib/setting-help";
import { locate } from "@/lib/nav";
import { SegTabs } from "./SegTabs";

/** Draws a pop-up (menu, calendar, filter) at the end of <body>. Position: fixed inside a frosted card (backdrop-filter)
 * is measured from the card, not the window, so pop-ups placed from getBoundingClientRect landed in the wrong spot,
 * scrolled the page and closed at once. Outside-click checks must test the pop-up's own ref as well. */
export function Float({ children, near }: { children: ReactNode; near?: { current: Element | null } }) {
  if (typeof document === "undefined") return null;
  // Inside an open <dialog> (top layer) the pop-up must stay in the dialog, or it is drawn behind it.
  const host = near?.current?.closest("dialog[open]") ?? document.body;
  return createPortal(children, host);
}

export const Icon = ({ name, fill, size }: { name: string; fill?: boolean; size?: number }) => (
  <span className={`ms${fill ? " fill" : ""}`} style={size ? { fontSize: size } : undefined} aria-hidden>
    {name}
  </span>
);

export function PageHead({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  const path = usePathname();
  // A page in the top-bar menu is named there: no visible title, and its buttons share one row with filters and table tools.
  // Detail pages (a policy set, an employee) and the portal keep their title.
  if (locate(path)?.page.href === path)
    return (
      <>
        <h1 className="sr-only">{title}</h1>
        <div className={`tab-row merged${path.startsWith("/attendance") ? " split" : ""}`}>
          <div id="tab-tools" className="tab-tools" />
          <div id="head-actions" className="row head-actions">{children}</div>
        </div>
      </>
    );
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          {sub && <p className="muted">{sub}</p>}
        </div>
        <div id="head-actions" className="row">{children}</div>
      </div>
      <SectionTabs />
    </>
  );
}

/** The row under the page title that holds page filters and table tools (TabTools); the section's pages are in the top bar. */
function SectionTabs() {
  const path = usePathname();
  return (
    // Attendance pages have many filters: they lay out left to right.
    <div className={`tab-row${path.startsWith("/attendance") ? " split" : ""}`}>
      <div id="tab-tools" className="tab-tools" />
    </div>
  );
}

/**
 * Puts its children (page filters, the table search) at the right end of the tab row under the page title, or with
 * `to="head-actions"` among the page title's buttons (a "New …" button rendered below the title).
 * Stays in place inside a modal, or when the page has no tab row. `claim`: only the first user of that name moves
 * (the page's main table, not a second one further down).
 */
export function TabTools({ children, className = "filters", claim, to = "tab-tools" }: { children: ReactNode; className?: string; claim?: string; to?: "tab-tools" | "head-actions" }) {
  const here = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const t = document.getElementById(to);
    if (!t || here.current?.closest("dialog")) return;
    if (claim) {
      if (t.dataset[claim]) return;
      t.dataset[claim] = "1";
    }
    setTarget(t);
    return () => {
      if (claim) delete t.dataset[claim];
    };
  }, [claim, to]);
  return target ? createPortal(<div className={className}>{children}</div>, target) : <div ref={here} className={className}>{children}</div>;
}

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "main" | "ghost" | "danger" | "link"; icon?: string };
export function Button({ kind = "ghost", icon, children, className, ...p }: BtnProps) {
  return (
    <button type="button" className={`btn ${kind} ${className ?? ""}`} {...p}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function Card({ title, actions, children, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <section className="card">
      {(title || actions) && (
        <header className="card-head">
          <h2>{title}</h2>
          <div className="row">{actions}</div>
        </header>
      )}
      <div className={pad ? "card-body" : undefined}>{children}</div>
    </section>
  );
}

/** Problem details as a banner: title, detail, and field errors not shown beside an input. */
/** Field names the server uses → the words the screens use. */
const FIELD_LABELS: Record<string, string> = {
  reason: "Reason", note: "Note", remarks: "Remarks", email: "Email", password: "Password", mobile: "Mobile number",
  full_name: "Name", display_name: "Name", name: "Name", code: "Code", short_code: "Short code", employee_code: "Employee code",
  employee_id: "Employee", employee_ids: "Employees", work_date: "Date", date: "Date", from: "From", to: "To",
  valid_from: "Starts on", valid_to: "Ends on", effective_from: "Starts on", effective_date: "Effective date",
  joining_date: "Joining date", date_of_birth: "Date of birth", last_working_day: "Last working day",
  start_time: "Start time", end_time: "End time", in_time: "Check-in", out_time: "Check-out", punch_time: "Punch time",
  branch_id: "Branch", branch_ids: "Branches", master_branch_id: "Branch", department_id: "Department", designation_id: "Designation",
  shift_id: "Shift", default_shift_id: "Shift", policy_set_id: "Policy", outcome: "Decision", file: "File", minutes: "Minutes",
  status: "Status", to_status: "New status", net_minutes: "Hours worked", deduction_days: "Deduction",
};

/** "items.1.from" → "Row 2 · From"; unknown names are written out in words ("window_start" → "Window start"). */
export function fieldLabel(field: string): string {
  return field
    .split(".")
    .filter((p) => p !== "items" && p !== "entries" && p !== "rows")
    .map((p) => (/^\d+$/.test(p) ? `Row ${Number(p) + 1}` : FIELD_LABELS[p] ?? (p.replace(/_ids?$/, "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()))))
    .join(" · ");
}

/** The heading for an error, in plain words. */
function errorTitle(e: ApiError, onlyInline: boolean): string {
  if (e.status === 0) return "Can't reach the server";
  if (e.code === "validation_failed" || e.status === 422 && e.errors.length) return onlyInline ? "Check the highlighted fields" : e.errors.length === 1 ? "One thing to fix" : "A few things to fix";
  if (e.code === "invalid_credentials") return "Wrong email or password";
  if (e.status === 401) return "Please sign in again";
  if (e.status === 403) return "You don't have permission for this";
  if (e.status === 404) return "Not found";
  if (e.status === 409) return e.title && !/^[a-z_]+$/.test(e.title) ? e.title : "This clashes with something already saved";
  if (e.status === 412) return "This was changed by someone else";
  if (e.status === 413) return "The file is too large";
  if (e.status === 429) return "Too many tries — wait a moment";
  if (e.status >= 500) return "Something went wrong on our side";
  return e.title && !/^[a-z_]+$/.test(e.title) ? e.title : "That didn't work";
}

/** The sentence under the heading, or nothing when the heading says it all. */
function errorDetail(e: ApiError, title: string): string {
  if (e.status === 0) return "Check your internet connection and try again.";
  if (e.code === "invalid_credentials") return "Check them and try again.";
  if (e.status === 401) return "Your session has ended.";
  if (e.status === 412) return "Reload the page to see the latest, then make your change again.";
  if (e.status >= 500) return "Nothing was saved. Try again; if it keeps happening, contact support.";
  if (e.code === "validation_failed") return "";
  const d = e.detail?.trim() ?? "";
  // Server details that are only a restatement or technical are left out.
  if (!d || d === title || d === e.title || /^[a-z_]+$/.test(d) || /`/.test(d)) return "";
  return d;
}

export function ErrorBox({ error, fields = [] }: { error: ApiError | null; fields?: string[] }) {
  if (!error) return null;
  const rest = error.errors.filter((e) => !fields.includes(e.field));
  const title = errorTitle(error, error.errors.length > 0 && rest.length === 0);
  const detail = errorDetail(error, title);
  // One problem: say it in the heading's sentence rather than as a list of one.
  const single = rest.length === 1 && !detail ? rest[0] : null;
  return (
    <div className="alert" role="alert" title={[error.code, error.status || ""].filter(Boolean).join(" · ")}>
      <Icon name="error" />
      <div>
        <strong>{title}</strong>
        {detail && <div>{detail}</div>}
        {single ? (
          <div>
            {single.field && <b>{fieldLabel(single.field)}: </b>}
            {single.message}
          </div>
        ) : (
          rest.length > 0 && (
            <ul>
              {rest.map((e, i) => (
                <li key={i}>
                  {e.field && <b>{fieldLabel(e.field)}: </b>}
                  {e.message}
                </li>
              ))}
            </ul>
          )
        )}
      </div>
    </div>
  );
}

/** Shimmering placeholder bar in the shape of the content that is coming. */
export const Skeleton = ({ w = "100%", h = 14, r }: { w?: number | string; h?: number | string; r?: number }) => (
  <span className="sk" style={{ width: w, height: h, borderRadius: r }} aria-hidden />
);

/** Skeleton of a table: header and rows. */
function TableSkeleton({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="sk-table" role="status" aria-label="Loading">
      <div className="sk-tr head">{Array.from({ length: cols }, (_, i) => <Skeleton key={i} w={`${50 + ((i * 17) % 35)}%`} h={10} />)}</div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="sk-tr">
          {Array.from({ length: cols }, (_, i) => <Skeleton key={i} w={`${45 + (((r + 1) * (i + 3) * 13) % 50)}%`} />)}
        </div>
      ))}
    </div>
  );
}

/** Loading placeholder. `full`: the whole app frame (first load); `table`: rows; otherwise a card of lines. */
export function Loading({ full, table }: { full?: boolean; table?: boolean }) {
  if (table) return <TableSkeleton />;
  if (full)
    return (
      <div className="sk-app" role="status" aria-label="Loading">
        <aside className="sk-rail">
          <Skeleton w={44} h={44} r={10} />
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} w={40} h={40} r={10} />)}
        </aside>
        <div className="sk-main">
          <div className="sk-top"><Skeleton w={220} h={16} /><Skeleton w={110} h={30} r={999} /></div>
          <div className="sk-body">
            <Skeleton w={280} h={34} r={8} />
            <Skeleton w="min(640px, 100%)" h={44} r={12} />
            <div className="sk-kpis">{Array.from({ length: 4 }, (_, i) => <div key={i} className="card sk-card"><Skeleton w="40%" h={12} /><Skeleton w="60%" h={26} /></div>)}</div>
            <div className="card"><TableSkeleton /></div>
          </div>
        </div>
      </div>
    );
  return (
    <div className="sk-block" role="status" aria-label="Loading">
      <Skeleton w="35%" h={18} />
      <Skeleton w="90%" />
      <Skeleton w="75%" />
      <Skeleton w="82%" />
      <Skeleton w="60%" />
    </div>
  );
}

/**
 * Indian mobile: fixed +91 prefix, 10 digits only. Takes and returns E.164 ("+919876543210"), as the API expects.
 * shortcut: assumes +91; a stored number from another country shows its digits only. Add a country picker if needed.
 */
export function PhoneInput({ value, onChange, ...p }: { value?: string | null; onChange: (e164: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const digits = (value ?? "").replace(/^\+91/, "").replace(/\D/g, "").slice(0, 10);
  return (
    <div className="phone">
      <span>+91</span>
      <input
        {...p}
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        pattern="[0-9]{10}"
        placeholder="10-digit number"
        value={digits}
        onChange={(e) => {
          const d = e.target.value.replace(/\D/g, "").slice(0, 10);
          onChange(d ? `+91${d}` : "");
        }}
      />
    </div>
  );
}

/** File chooser (replaces the browser's button): click or drop a file; shows the chosen name and size. */
export function FilePick({ file, onPick, accept, hint }: { file: File | null; onPick: (f: File | null) => void; accept?: string; hint?: string }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!file && input.current) input.current.value = "";
  }, [file]);
  const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
  return (
    <label
      className={`file-pick${over ? " over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f) onPick(f);
      }}
    >
      <input ref={input} type="file" accept={accept} onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
      <span className="tile"><Icon name={file ? "description" : "upload_file"} /></span>
      <span className="t">
        <b>{file ? file.name : "Choose a file or drop it here"}</b>
        <small>{file ? size(file.size) : hint ?? accept?.split(",").join(", ")}</small>
      </span>
      {file ? (
        <button type="button" className="icon-btn" aria-label="Remove file" onClick={(e) => { e.preventDefault(); onPick(null); }}>
          <Icon name="close" />
        </button>
      ) : (
        <span className="btn ghost">Browse</span>
      )}
    </label>
  );
}

export function Empty({ children = "Nothing here yet." }: { children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="tile"><Icon name="inbox" fill /></span>
      <span>{children}</span>
    </div>
  );
}

/** Labelled input; shows the server's message for `name` when error names it. */
export function Field({
  label,
  name,
  error,
  hint,
  children,
  wide,
  required,
  info,
}: {
  label: string;
  name?: string;
  error?: ApiError | null;
  hint?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  /** Shows a red asterisk; the server still decides. */
  required?: boolean;
  /** An ⓘ beside the label explaining the field, with an example. */
  info?: Help;
}) {
  const msg = name && error ? error.field(name) : undefined;
  return (
    <label className={`field${wide ? " wide" : ""}${msg ? " bad" : ""}`}>
      <span>
        {label}
        {required && <b className="req" title="Required"> *</b>}
        {info && <InfoTip label={label} help={info} />}
      </span>
      {children}
      {msg ? <small className="err">{msg}</small> : hint ? <small className="muted">{hint}</small> : null}
    </label>
  );
}

/** ⓘ beside a setting: opens what it does in plain English and an example. Closes on Escape or a click outside. */
export function InfoTip({ label, help }: { label: string; help: Help }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: globalThis.MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", out);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <span className="info-tip" ref={ref}>
      <button type="button" className="info-btn" aria-label={`What "${label}" means`} aria-expanded={open}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(!open); }}>
        <Icon name="info" size={16} />
      </button>
      {open && (
        <span className="info-pop" role="note">
          <span>{help.what}</span>
          <span className="info-eg"><b>Example:</b> {help.eg}</span>
        </span>
      )}
    </span>
  );
}

export type Opt = { value: string; label: string };

/** Option text as shown: underscores become spaces and the first letter is a capital ("half_day" → "Half day"). */
export const optLabel = (s: string) => {
  const t = s.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

type DropProps = {
  options: Opt[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  style?: React.CSSProperties;
  id?: string;
  "aria-label"?: string;
  /** Server-side search: the box always shows and each keystroke calls this; options are not filtered here. */
  onSearch?: (q: string) => void;
  /** Always show the search box (by default only for more than 8 options). */
  search?: boolean;
};

/**
 * Custom dropdown (replaces the browser <select>). The list is position: fixed under the trigger so cards, tables
 * and modals never clip it, and it stays inside the trigger's DOM so it also works within a <dialog>.
 */
function Dropdown({
  options,
  placeholder,
  disabled,
  className,
  style,
  id,
  multi,
  isOn,
  pick,
  shown,
  onSearch,
  search,
  ...aria
}: DropProps & { multi: boolean; isOn: (v: string) => boolean; pick: (v: string) => void; shown: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean }>();
  const wrap = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const searchable = search ?? (options.length > 8 || !!onSearch);
  const items = useMemo(() => {
    const k = q.trim().toLowerCase();
    return k && !onSearch ? options.filter((o) => o.label.toLowerCase().includes(k)) : options;
  }, [options, q, onSearch]);

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const up = r.bottom + 300 > window.innerHeight && r.top > 300;
    setPos({ left: r.left, top: up ? r.top - 6 : r.bottom + 6, width: r.width, up });
  };
  const show = () => {
    if (disabled) return;
    place();
    setQ("");
    setHi(Math.max(0, options.findIndex((o) => isOn(o.value))));
    setOpen(true);
  };
  const close = (focus = true) => {
    setOpen(false);
    if (focus) btn.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node) && close(false);
    // Any scroll outside the list moves the trigger: close rather than float in the wrong place.
    const scroll = (e: Event) => !list.current?.contains(e.target as Node) && close(false);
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
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hi, open]);

  const choose = (v: string) => {
    pick(v);
    if (!multi) close();
  };
  const key = (e: React.KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      close(e.key === "Escape");
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHi((h) => Math.min(items.length - 1, h + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHi((h) => Math.max(0, h - 1));
    } else if (e.key === "Enter" || (e.key === " " && !searchable)) {
      e.preventDefault();
      if (items[hi]) choose(items[hi].value);
    }
  };

  return (
    <div ref={wrap} className={`dd${open ? " open" : ""}${className ? " " + className : ""}`} style={style} onKeyDown={key}>
      <button
        ref={btn}
        id={id}
        type="button"
        className="dd-btn"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={aria["aria-label"]}
        // Inside a <label>, a click on the list would re-click this button; only real clicks on it toggle.
        onClick={(e) => {
          e.preventDefault();
          if (open) close();
          else show();
        }}
      >
        <span className="dd-val">{shown}</span>
        <Icon name="expand_more" />
      </button>
      {open && pos && (
        <Float near={wrap}>
        <div
          ref={pop}
          className={`dd-pop${pos.up ? " up" : ""}`}
          style={{ left: pos.left, top: pos.top, minWidth: pos.width }}
          onClick={(e) => e.preventDefault()}
        >
          {searchable && (
            <div className="dd-search">
              <Icon name="search" />
              <input
                autoFocus
                value={q}
                placeholder="Search…"
                aria-label="Search options"
                onChange={(e) => {
                  setQ(e.target.value);
                  setHi(0);
                  onSearch?.(e.target.value);
                }}
              />
            </div>
          )}
          <ul ref={list} role="listbox" aria-multiselectable={multi || undefined} tabIndex={-1}>
            {placeholder !== undefined && !multi && !q && (
              <li role="option" aria-selected={isOn("")} className={`dd-opt muted${isOn("") ? " on" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={() => choose("")}>
                {placeholder}
              </li>
            )}
            {items.map((o, i) => (
              <li
                key={o.value}
                data-i={i}
                role="option"
                aria-selected={isOn(o.value)}
                className={`dd-opt${isOn(o.value) ? " on" : ""}${i === hi ? " hi" : ""}`}
                onMouseEnter={() => setHi(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o.value)}
              >
                {multi && <span className="dd-check"><Icon name={isOn(o.value) ? "check_box" : "check_box_outline_blank"} fill={isOn(o.value)} /></span>}
                <span>{optLabel(o.label)}</span>
                {!multi && isOn(o.value) && <Icon name="check" />}
              </li>
            ))}
            {!items.length && <li className="dd-none muted">No matches</li>}
          </ul>
        </div>
        </Float>
      )}
    </div>
  );
}

export function Select({
  value,
  onChange,
  ...p
}: { value: string | undefined | null; onChange: (v: string) => void } & DropProps) {
  const v = value ?? "";
  // With server search the chosen option can drop out of `options`; keep showing its label.
  const last = useRef<Opt | undefined>(undefined);
  const found = p.options.find((o) => o.value === v);
  if (found) last.current = found;
  const cur = found ?? (last.current?.value === v && v ? last.current : undefined);
  return (
    <Dropdown
      {...p}
      multi={false}
      isOn={(x) => x === v}
      pick={onChange}
      shown={cur ? optLabel(cur.label) : <span className="muted">{p.placeholder || "Select…"}</span>}
    />
  );
}

/** Pick several; shows the first picks and a count. */
export function MultiSelect({ value, onChange, ...p }: { value: string[]; onChange: (v: string[]) => void } & DropProps) {
  const names = p.options.filter((o) => value.includes(o.value)).map((o) => optLabel(o.label));
  return (
    <Dropdown
      {...p}
      multi
      isOn={(x) => value.includes(x)}
      pick={(x) => onChange(value.includes(x) ? value.filter((y) => y !== x) : [...value, x])}
      shown={
        names.length ? (
          names.length <= 2 ? names.join(", ") : `${names.slice(0, 2).join(", ")} +${names.length - 2}`
        ) : (
          <span className="muted">{p.placeholder || "Select…"}</span>
        )
      }
    />
  );
}

/** Right-side drawer for forms; `center` for short confirmations. */
export function Modal({ open, title, onClose, children, footer, wide, center }: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; center?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const downOutside = useRef(false);
  // The dialog element itself is the backdrop area; its content fills the panel, so a target of the dialog that lies
  // outside the panel's box is a backdrop click.
  const outside = (e: ReactMouseEvent) => {
    if (e.target !== ref.current) return false;
    const r = ref.current.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    // A click on the backdrop (outside the panel) closes it; a drag that starts inside and ends outside does not.
    <dialog ref={ref} className={`modal${wide ? " wide" : ""}${center ? " center" : ""}`} onClose={onClose}
      onMouseDown={(e) => { downOutside.current = outside(e); }}
      onClick={(e) => { if (downOutside.current && outside(e)) onClose(); downOutside.current = false; }}>
      {open && (
        <>
          <header className="card-head">
            <h2>{title}</h2>
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <Icon name="close" />
            </button>
          </header>
          <div className="card-body">{children}</div>
          {footer && <footer className="modal-foot">{footer}</footer>}
        </>
      )}
    </dialog>
  );
}

const GOOD = ["active", "approved", "present", "reviewed", "ok", "leave", "informed_leave", "permission", "accepted", "enrolled", "finalised", "done", "effective", "completed", "employee_portal"];
const WARN = ["pending", "escalated", "pending_approval", "probation", "notice", "draft", "scheduled", "provisional", "half_day", "processing", "queued", "irregular", "to_review", "yet_to_review", "mark", "flagged"];
const BAD = ["inactive", "rejected", "auto_rejected", "exited", "absent", "suspended", "discarded", "failed", "locked", "voided", "withdrawn", "cancelled", "uninformed_leave"];
export function Pill({ value }: { value?: string | null }) {
  if (!value) return <span className="muted">—</span>;
  const tone = GOOD.includes(value) ? "good" : WARN.includes(value) ? "warn" : BAD.includes(value) ? "bad" : "";
  return <span className={`pill ${tone}`}>{value.replace(/_/g, " ")}</span>;
}

export const Code = ({ children }: { children: ReactNode }) => <span className="code">{children}</span>;

/** In-page tabs: our segmented tabs (components/SegTabs.tsx). */
export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: string }[] }) {
  return (
    <SegTabs tablist items={tabs.map((t) => t.label)}
      value={Math.max(0, tabs.findIndex((t) => t.value === value))} onChange={(i) => onChange(tabs[i].value)} />
  );
}

/** filter: values the column filter keeps when the table opens (e.g. ["active"]). */
/** tight: a narrow column (e.g. one day of a month); its sort arrow shows only when sorted, its filter on hover. */
type Col<T> = { h: ReactNode; c: (r: T) => ReactNode; w?: string; right?: boolean; filter?: string[]; tight?: boolean };
const text = (v: unknown): string | null => (typeof v === "string" || typeof v === "number" ? String(v) : null);
const label = (h: ReactNode, i: number) => text(h) || `Column ${i + 1}`;
/** A cell's text, read from its children (or a Pill's value); null when it has none. */
const plain = (v: unknown): string | null => {
  if (v == null || typeof v === "boolean") return null;
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (Array.isArray(v)) {
    const parts = v.map(plain).filter((x): x is string => x !== null);
    // Text pieces ("5", " m") join as they are; a list of elements (tags) reads "late, missed_punch".
    return parts.length ? parts.join(v.some((x) => x && typeof x === "object") ? ", " : "") : null;
  }
  if (typeof v === "object" && "props" in v) {
    const p = ((v as { props?: { children?: unknown; value?: unknown } }).props ?? {});
    return plain(p.children) ?? (typeof p.value === "string" ? p.value : null);
  }
  return null;
};
const BLANK = "";

/** One column's filter: search, tick the values to keep, Apply. */
/**
 * Filter fields that apply only on Submit: edit `draft`, and `submit` (a button for the filter bar) hands it to
 * `apply`. The draft follows the applied value when that changes from elsewhere.
 */
export function useDraft<T>(value: T, apply: (v: T) => void) {
  const [draft, setDraft] = useState(value);
  const key = JSON.stringify(value);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setDraft(value), [key]);
  const dirty = JSON.stringify(draft) !== key;
  const submit = (
    <Button kind={dirty ? "main" : undefined} icon="check" className="filter-submit" title={dirty ? "Apply the filters" : "Filters applied"} onClick={() => apply(draft)}>
      Submit
    </Button>
  );
  return { draft, setDraft, dirty, submit };
}

/** One filterable field of a list that is not a Table (cards, review rows): its label and the text of each row. */
export type RowFilterCol<T> = { label: string; get: (r: T) => string | null | undefined };

/**
 * Column filters for lists that are not a Table: a bar with one Excel-style filter per field (the same pop-up as a
 * Table's column filter). Returns the rows that pass and the bar to show above the list.
 */
export function useRowFilters<T>(rows: T[], cols: RowFilterCol<T>[]) {
  const [f, setF] = useState<Record<string, Set<string>>>({});
  const [open, setOpen] = useState<{ label: string; at: DOMRect } | null>(null);
  const val = (c: RowFilterCol<T>, r: T) => c.get(r) || BLANK;
  const pass = (r: T, skip?: string) => cols.every((c) => c.label === skip || !f[c.label] || f[c.label].has(val(c, r)));
  const filtered = rows.filter((r) => pass(r));
  // Values left by the other filters, plus this field's own ticks so they can be unticked.
  const values = (label: string) => {
    const c = cols.find((x) => x.label === label)!;
    const v = new Set(rows.filter((r) => pass(r, label)).map((r) => val(c, r)));
    f[label]?.forEach((x) => v.add(x));
    return [...v].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  };
  const active = Object.keys(f).length > 0;
  const popup = open && (
    <ColFilter values={values(open.label)} picked={f[open.label]} at={open.at} onClose={() => setOpen(null)}
      onApply={(v) => { const n = { ...f }; if (v) n[open.label] = v; else delete n[open.label]; setF(n); setOpen(null); }} />
  );
  const bar = (
    <div className="row-filters" role="toolbar" aria-label="Filters">
      <Icon name="filter_list" />
      {cols.map((c) => (
        <button key={c.label} type="button" className={`rf-btn${f[c.label] ? " on" : ""}`} aria-label={`Filter ${c.label}`}
          onClick={(e) => setOpen({ label: c.label, at: e.currentTarget.getBoundingClientRect() })}>
          {c.label}{f[c.label] ? ` · ${f[c.label].size}` : ""} <Icon name="expand_more" />
        </button>
      ))}
      {active && <button type="button" className="btn link" onClick={() => setF({})}>Clear filters</button>}
      {active && <span className="muted small">{filtered.length} of {rows.length} shown</span>}
      {popup}
    </div>
  );
  /** For a filter opened from elsewhere (a column header): open one field's pop-up, and how many values it keeps. */
  const openAt = (label: string, at: DOMRect) => setOpen({ label, at });
  const picked = (label: string) => f[label]?.size ?? 0;
  const clearOne = (label: string) => setF((x) => { const n = { ...x }; delete n[label]; return n; });
  return { filtered, bar, popup, active, openAt, picked, clearOne, clear: () => setF({}) };
}

function ColFilter({ values, picked, at, onApply, onClose }: { values: string[]; picked?: Set<string>; at: DOMRect; onApply: (v?: Set<string>) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  // No filter yet means every value shows, so every box starts ticked (as in Excel).
  const [draft, setDraft] = useState<Set<string>>(new Set(picked ?? values));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => !box.current?.contains(e.target as Node) && onClose();
    const scroll = (e: Event) => !box.current?.contains(e.target as Node) && onClose();
    document.addEventListener("mousedown", down);
    window.addEventListener("scroll", scroll, true);
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [onClose]);
  const k = q.trim().toLowerCase();
  const items = k ? values.filter((v) => optLabel(v || "(Blank)").toLowerCase().includes(k)) : values;
  const all = items.length > 0 && items.every((v) => draft.has(v));
  const flip = (v: string) => setDraft((d) => {
    const n = new Set(d);
    if (n.has(v)) n.delete(v); else n.add(v);
    return n;
  });
  const left = Math.max(8, Math.min(at.left, window.innerWidth - 288));
  return (
    <Float>
    <div ref={box} className="col-filter card" style={{ left, top: at.bottom + 4 }} onClick={(e) => e.stopPropagation()}>
      <div className="dd-search">
        <Icon name="search" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search values" />
      </div>
      <div className="col-filter-list">
        <label className="check"><input type="checkbox" checked={all} onChange={() => setDraft((d) => {
          const n = new Set(d);
          items.forEach((v) => (all ? n.delete(v) : n.add(v)));
          return n;
        })} /> Select all</label>
        {items.map((v) => (
          <label key={v} className="check"><input type="checkbox" checked={draft.has(v)} onChange={() => flip(v)} /> {v === BLANK ? <span className="muted">(Blank)</span> : optLabel(v)}</label>
        ))}
        {!items.length && <span className="muted small">No matches</span>}
      </div>
      <div className="col-filter-foot">
        <button type="button" className="btn link" onClick={() => onApply(undefined)}>Clear filter</button>
        <span className="row" style={{ gap: 8 }}>
          <Button onClick={onClose}>Cancel</Button>
          {/* Everything ticked is the same as no filter; nothing ticked would hide every row. */}
          <Button kind="main" disabled={!draft.size} onClick={() => onApply(values.every((v) => draft.has(v)) ? undefined : draft)}>Submit</Button>
        </span>
      </div>
    </div>
    </Float>
  );
}

/**
 * Data table (HRMS style): search, sortable columns, column picker, CSV export and paging over the rows
 * already loaded; cards on phones. Columns whose cell is plain text or a number sort, search and export by it.
 * shortcut: search/sort/paging cover only the loaded rows; server-side filters stay above the table.
 */
/** fit: columns share the width and cells wrap, so the table scrolls sideways only below minWidth (px). */
export function Table<T>({ rows, cols, onRow, empty, name, search = true, exports = false, fill = true, fit = false, minWidth, tools: showTools = true, shownRef }: { rows: T[] | undefined | null; cols: Col<T>[]; onRow?: (r: T) => void; empty?: ReactNode; name?: string; search?: boolean; exports?: boolean; fill?: boolean; fit?: boolean; minWidth?: number; tools?: boolean; /** Gets the rows left after search and column filters (for "select all shown"). */ shownRef?: { current: T[] } }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ i: number; asc: boolean } | null>(null);
  const [hidden, setHidden] = useState<Record<number, boolean>>({});
  const [menu, setMenu] = useState(false);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  // Column filters: kept values per column index; the open filter and where its header is.
  const [filters, setFilters] = useState<Record<number, Set<string>>>(() => Object.fromEntries(cols.flatMap((c, i) => (c.filter ? [[i, new Set(c.filter)]] : []))));
  const [open, setOpen] = useState<{ i: number; at: DOMRect } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // fill: size the scroll area to the space left on screen, so the footer sits at the bottom even with few rows.
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = wrapRef.current;
    if (!fill || !el || el.closest(".modal")) return;
    const fit = () => {
      const foot = el.parentElement?.querySelector(".tbl-foot")?.getBoundingClientRect().height ?? 0;
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.height = `${Math.max(240, window.innerHeight - top - foot - 26)}px`; // 26: page padding + card border
    };
    // Re-fit when anything above moves (tools arriving in the tab row, banners); same input gives the same height, so no loop.
    const ro = new ResizeObserver(fit);
    ro.observe(document.body);
    window.addEventListener("resize", fit);
    return () => { ro.disconnect(); window.removeEventListener("resize", fit); };
  }, [fill, rows]);
  // With filters or search on, an export first asks: the filtered rows or all of them.
  const [ask, setAsk] = useState<null | "csv" | "pdf">(null);
  // Download name: the table's name, else the page title; no characters Windows rejects in file names.
  const fileName = () => (name || document.querySelector("h1")?.textContent || "export").replace(/[\\/:*?"<>|]/g, "-");
  useEffect(() => {
    if (!menu) return;
    const down = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [menu]);

  const list = useMemo(() => {
    let out = rows ?? [];
    const k = q.trim().toLowerCase();
    for (const [i, keep] of Object.entries(filters)) out = out.filter((r) => keep.has(plain(cols[+i]?.c(r)) ?? BLANK));
    if (k) out = out.filter((r) => cols.some((c) => plain(c.c(r))?.toLowerCase().includes(k)) || JSON.stringify(r).toLowerCase().includes(k));
    if (sort) {
      const c = cols[sort.i];
      out = [...out].sort((a, b) => {
        const x = plain(c.c(a)) ?? "";
        const y = plain(c.c(b)) ?? "";
        const n = x !== "" && y !== "" && !isNaN(+x) && !isNaN(+y) ? +x - +y : x.localeCompare(y, undefined, { numeric: true });
        return sort.asc ? n : -n;
      });
    }
    return out;
  }, [rows, cols, q, sort, filters]);
  if (shownRef) shownRef.current = list;

  if (!rows) return <Loading table />;
  const shown = cols.map((c, i) => ({ ...c, i })).filter((c) => !hidden[c.i]);
  const pages = Math.max(1, Math.ceil(list.length / size));
  const at = Math.min(page, pages);
  const slice = list.slice((at - 1) * size, at * size);
  const sortable = (c: Col<T>) => rows.length > 1 && !!text(c.h) && rows.some((r) => plain(c.c(r)) !== null);
  // Distinct cell texts of a column, for its filter (only columns with a heading and some text). The other columns'
  // filters apply first, so a value no remaining row has is not offered (a branch with no late arrivals hides "late").
  const valuesOf = (i: number) => {
    let pool = rows;
    for (const [j, keep] of Object.entries(filters)) if (+j !== i) pool = pool.filter((r) => keep.has(plain(cols[+j]?.c(r)) ?? BLANK));
    const vals = new Set(pool.map((r) => plain(cols[i].c(r)) ?? BLANK));
    filters[i]?.forEach((v) => vals.add(v)); // keep this column's own ticks visible so they can be unticked
    return [...vals].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  };
  const filterable = (c: Col<T>) => !!text(c.h) && rows.some((r) => plain(c.c(r)) !== null);
  // A column counts as filtered only when its filter hides a row: a default "Active" with no inactive rows is not shown.
  const hiding = new Set(Object.entries(filters).filter(([i, keep]) => (rows ?? []).some((r) => !keep.has(plain(cols[+i]?.c(r)) ?? BLANK))).map(([i]) => +i));
  const filtered = hiding.size > 0 || q.trim() !== "";
  // tools={false}: no search, columns or export buttons (sort and column filters stay).
  const tools = showTools && rows.length > 0;
  const csv = (out: T[]) => {
    const line = (vals: string[]) => vals.map((v) => `"${v.replace(/"/g, '""')}"`).join(",");
    const useful = shown.filter((c) => text(c.h));
    const body = [line(useful.map((c) => label(c.h, c.i))), ...out.map((r) => line(useful.map((c) => plain(c.c(r)) ?? "")))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([body], { type: "text/csv" }));
    a.download = `${fileName()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const go = (kind: "csv" | "pdf", out: T[]) => {
    setAsk(null);
    if (kind === "csv") csv(out);
    else pdf(out, out === list ? applied() : "");
  };
  const exportAs = (kind: "csv" | "pdf") => (list.length !== rows.length ? setAsk(kind) : go(kind, list)); // ask only when filters hide some rows
  // What the filters and search keep, for the top of a PDF: "Branch: CBE, CHN · Search: ravi".
  const applied = () =>
    [...Object.entries(filters).map(([i, keep]) => `${label(cols[+i].h, +i)}: ${[...keep].join(", ")}`), ...(q.trim() ? [`Search: ${q.trim()}`] : [])].join(" · ");
  // PDF built in the browser and downloaded: title, filters, the table, and a footer with print time and page numbers.
  // shortcut: PDFs are not audited like the server exports; build them on the server if they must be.
  const pdf = async (out: T[], note: string) => {
    const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const useful = shown.filter((c) => text(c.h));
    doc.setFontSize(13).text(fileName(), 10, 13);
    doc.setFontSize(8).setTextColor(90).text(`${out.length} rows${note ? ` · ${note}` : ""}`, 10, 18, { maxWidth: 277 });
    autoTable(doc, {
      startY: 22,
      margin: { left: 10, right: 10, bottom: 14 },
      head: [useful.map((c) => label(c.h, c.i))],
      body: out.map((r) => useful.map((c) => plain(c.c(r)) ?? "")),
      styles: { fontSize: 7, cellPadding: 1.2, lineColor: 200, lineWidth: 0.1, textColor: 20 },
      headStyles: { fillColor: 235, textColor: 20, fontStyle: "bold" },
      columnStyles: Object.fromEntries(useful.map((c, j) => [j, { halign: c.right ? "right" : "left" }])),
    });
    const when = new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
    const total = doc.getNumberOfPages();
    for (let i = 1; i <= total; i++) {
      doc.setPage(i).setFontSize(7).setTextColor(110);
      doc.text(when, 10, 203);
      doc.text(`Page ${i} of ${total}`, 287, 203, { align: "right" });
    }
    doc.save(`${fileName()}.pdf`);
  };
  const [first, second, ...rest] = shown;
  return (
    <div>
      <Modal center open={!!ask} title={ask === "pdf" ? "Export PDF" : "Export CSV"} onClose={() => setAsk(null)}
        footer={<>
          <Button onClick={() => setAsk(null)}>Cancel</Button>
          <Button onClick={() => go(ask!, rows)}>All data ({rows.length})</Button>
          <Button kind="main" onClick={() => go(ask!, list)}>Filtered data ({list.length})</Button>
        </>}>
        <p>Filters or search are applied. Export only the {list.length} matching rows, or all {rows.length} rows?</p>
      </Modal>
      {tools && (
        <div className="tbl-bar">
          {/* Search, Columns and Export go to the tab row with the page filters (TabTools); here only inside a modal. */}
          <TabTools className="tbl-tools" claim="table">
            {search && (
              <SearchToggle value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search this table" />
            )}
            <div className="row tbl-actions">
              {filtered && <Button icon="filter_alt_off" onClick={() => { setFilters({}); setQ(""); setPage(1); }} title="Clear all filters"><span className="lbl">Clear filters</span></Button>}
              <div className="menu-wrap" ref={menuRef}>
                <Button icon="view_column" onClick={() => setMenu(!menu)} aria-expanded={menu} aria-label="Columns" title="Columns"><span className="lbl">Columns</span></Button>
                {menu && (
                  <div className="card menu cols-menu">
                    {cols.map((c, i) =>
                      text(c.h) ? (
                        <label key={i}>
                          <input type="checkbox" checked={!hidden[i]} onChange={() => setHidden({ ...hidden, [i]: !hidden[i] })} />
                          {label(c.h, i)}
                        </label>
                      ) : null,
                    )}
                  </div>
                )}
              </div>
              {exports && <Button icon="download" onClick={() => exportAs("csv")} aria-label="Export CSV" title="Export CSV"><span className="lbl">Export CSV</span></Button>}
              {/* shortcut: PDF is the browser's print view, not audited; build on the server if PDFs must be audited. */}
              {exports && <Button icon="picture_as_pdf" onClick={() => exportAs("pdf")} aria-label="Export PDF" title="Export PDF"><span className="lbl">PDF</span></Button>}
            </div>
          </TabTools>
        </div>
      )}
      {!rows.length ? (
        <div className="empty">
          <span className="tile"><Icon name="inbox" fill /></span>
          <span>{empty ?? "Nothing here yet."}</span>
        </div>
      ) : (
        <>
          {/* Header and footer stay put; only the rows scroll. */}
          <div ref={wrapRef} className={`table-wrap has-cards table-scroll${fill ? " fill" : ""}`}>
            <table className={`table${fit ? " fit" : ""}`} style={minWidth ? { minWidth } : undefined}>
              <thead>
                <tr>
                  {shown.map((c) => {
                    const on = hiding.has(c.i);
                    return (
                      <th key={c.i} className={[on && "filtered", c.tight && "tight"].filter(Boolean).join(" ") || undefined} title={on ? `Filtered: ${[...filters[c.i]].map((v) => v || "(Blank)").join(", ")}` : undefined} style={{ width: c.w, textAlign: c.right ? "right" : undefined }} aria-sort={sort?.i === c.i ? (sort.asc ? "ascending" : "descending") : undefined}>
                        <span className="th-in">
                          {sortable(c) ? (
                            <button onClick={() => setSort(sort?.i === c.i ? { i: c.i, asc: !sort.asc } : { i: c.i, asc: true })} title={`Sort by ${label(c.h, c.i)}`}>
                              <span className="th-title">{c.h}</span>
                              {(!c.tight || sort?.i === c.i) && <Icon name={sort?.i === c.i ? (sort.asc ? "arrow_upward" : "arrow_downward") : "unfold_more"} />}
                            </button>
                          ) : (
                            <span className="th-title">{c.h}</span>
                          )}
                          {filterable(c) && (
                            <button className={`th-filter${on ? " on" : ""}`} title="Filter" aria-label={`Filter ${label(c.h, c.i)}`}
                              onClick={(e) => setOpen(open?.i === c.i ? null : { i: c.i, at: (e.currentTarget as HTMLElement).getBoundingClientRect() })}>
                              <Icon name="filter_list" />
                            </button>
                          )}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {slice.map((r, i) => (
                  <tr key={i} onClick={onRow ? () => onRow(r) : undefined} className={onRow ? "click" : undefined}>
                    {shown.map((c) => (
                      <td key={c.i} className={[c.right && "num", c.tight && "tight"].filter(Boolean).join(" ") || undefined}>{c.c(r)}</td>
                    ))}
                  </tr>
                ))}
                {!list.length && (
                  <tr>
                    <td colSpan={shown.length} className="muted" style={{ textAlign: "center", padding: 28 }}>
                      Nothing matches. <button type="button" className="btn link" onClick={() => { setFilters({}); setQ(""); }}>Clear filters</button>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {open && (
            <ColFilter
              values={valuesOf(open.i)}
              picked={filters[open.i]}
              at={open.at}
              onClose={() => setOpen(null)}
              onApply={(v) => {
                const n = { ...filters };
                if (v) n[open.i] = v; else delete n[open.i];
                setFilters(n);
                setPage(1);
                setOpen(null);
              }}
            />
          )}
          <div className="tbl-cards">
            {slice.map((r, i) => (
              <div key={i} className="tbl-card" onClick={onRow ? () => onRow(r) : undefined}>
                <div className="t">{first?.c(r)}</div>
                {second && <div className="s">{second.c(r)}</div>}
                {rest.length > 0 && (
                  <dl>
                    {rest.map((c) => (
                      // A column with no heading (row actions) takes the card's full width.
                      <div key={c.i} className={text(c.h) ? undefined : "wide"}>
                        {text(c.h) && <dt>{c.h}</dt>}
                        <dd>{c.c(r)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            ))}
          </div>
          <div className="tbl-foot">
            <div className="row">
              <span>
                {list.length ? <>Showing <b>{(at - 1) * size + 1}–{Math.min(at * size, list.length)}</b> of <b>{list.length}</b> records</> : "0 records"}
                {filtered && <span className="muted"> (filtered from {rows.length})</span>}
              </span>
              {list.length > 10 && (
                <Select
                  value={String(size)}
                  onChange={(v) => { setSize(+v); setPage(1); }}
                  options={[10, 25, 50, 100].map((n) => ({ value: String(n), label: `${n} / page` }))}
                  aria-label="Rows per page"
                />
              )}
            </div>
            {pages > 1 && (
              <div className="row">
                <Button icon="chevron_left" disabled={at <= 1} onClick={() => setPage(at - 1)}>Prev</Button>
                <span>Page {at} of {pages}</span>
                <Button disabled={at >= pages} onClick={() => setPage(at + 1)}>Next <Icon name="chevron_right" /></Button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Asks for a reason, then runs onConfirm(reason). Many state changes require one. */
export function ReasonDialog({
  open,
  title,
  label = "Reason",
  required = true,
  confirm = "Confirm",
  onClose,
  onConfirm,
  error,
  busy,
  children,
}: {
  open: boolean;
  title: string;
  label?: string;
  required?: boolean;
  confirm?: string;
  onClose: () => void;
  onConfirm: (reason: string) => void;
  error?: ApiError | null;
  busy?: boolean;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <Modal
      open={open}
      center
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="main" disabled={busy} onClick={() => onConfirm(ref.current?.value.trim() ?? "")}>
            {confirm}
          </Button>
        </>
      }
    >
      {children}
      <Field label={label + (required ? "" : " (optional)")} name="reason" error={error}>
        <textarea ref={ref} rows={3} />
      </Field>
      <ErrorBox error={error ?? null} fields={["reason"]} />
    </Modal>
  );
}

export const fmtDate = (d?: string | null) => (d ? new Date(d.length === 10 ? d + "T00:00:00" : d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
export const fmtTime = (d?: string | null) => (d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
export const mins = (m?: number | null) => (m == null ? "—" : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`);

/** A titled row of stat cards, one per label. */
export function CountCards({ title, items, empty = "No employees yet." }: { title: string; items: { label: React.ReactNode; value: React.ReactNode; key?: string }[]; empty?: string }) {
  return (
    <section>
      <h3 style={{ margin: "4px 0 10px" }}>{title}</h3>
      {items.length ? (
        <div className="grid3 kpis4">
          {items.map((i, n) => (
            <div key={i.key ?? n} className="card kpi">
              <div className="kpi-top"><span>{i.label}</span></div>
              <div className="v">{i.value}</div>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted small">{empty}</p>
      )}
    </section>
  );
}

/** A count tile: label, icon and a big number; a link when href is given. sub: a line under the number. */
export function Kpi({ l, v, i, href, loading, sub }: { l: string; v: React.ReactNode; i: string; href?: string; loading?: boolean; sub?: ReactNode }) {
  const body = (
    <div className="card kpi">
      <div className="kpi-top">
        <span>{l}</span>
        <span className="tile"><Icon name={i} fill /></span>
      </div>
      <div className="v">{loading ? <Skeleton w={64} h={26} /> : v}</div>
      {sub && <div className="muted small" style={{ marginTop: 4 }}>{sub}</div>}
    </div>
  );
  return href ? <Link href={href} style={{ color: "inherit", textDecoration: "none" }}>{body}</Link> : body;
}

/** A search that is just an icon until clicked; it then opens into a box. It stays open while it holds text;
 *  Escape clears and closes it. */
export function SearchToggle({ value, onChange, placeholder = "Search records…", label = "Search", className = "" }: {
  value: string; onChange: (v: string) => void; placeholder?: string; label?: string; className?: string;
}) {
  const [open, setOpen] = useState(!!value);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (value) setOpen(true); }, [value]);
  const show = () => { setOpen(true); requestAnimationFrame(() => input.current?.focus()); };
  return (
    <div className={`search-x${open ? " open" : ""}${className ? ` ${className}` : ""}`}>
      <button type="button" className="btn icon search-x-btn" aria-label={label} title={label} aria-expanded={open}
        onMouseDown={(e) => { if (open) e.preventDefault(); }} onClick={show}>
        <Icon name="search" />
      </button>
      <input ref={input} type="text" value={value} placeholder={placeholder} aria-label={label} tabIndex={open ? 0 : -1}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => { if (!value) setOpen(false); }}
        onKeyDown={(e) => { if (e.key === "Escape") { onChange(""); setOpen(false); input.current?.blur(); } }} />
      {open && value && (
        <button type="button" className="search-x-clear" aria-label="Clear search" title="Clear search"
          onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(""); input.current?.focus(); }}>
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}

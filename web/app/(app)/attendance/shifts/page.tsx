"use client";
import { useEffect, useState } from "react";
import { Button, Card, Code, ErrorBox, Field, fmtDate, Icon, Modal, MultiSelect, PageHead, Pill, ReasonDialog, Select, Table } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { today, useAction, useApi, useCan } from "@/lib/hooks";
import { BreakScope, useBranches, useShiftSettings } from "@/lib/lookups";
import { hhmm, toTime } from "../_shared";
import { NewTemplate } from "../breaks/NewTemplate";
import { DateInput, TimeInput } from "@/components/DateTime";

type Times = Record<string, any>;
type Shift = { id: string; code: string; name: string; branch_ids: string[]; state: string; version: number; current: (Times & { valid_from: string }) | null };

// ShiftTimes defaults (core/src/shifts.rs).
const DEFAULT_TIMES: Times = {
  kind: "fixed", start_time: "09:00", end_time: "18:00", is_night: false, night_date_rule: "start_date", required_minutes: 480,
  window_before_min: 180, window_after_min: 360, flex_earliest: "", flex_latest: "", core_start: "", core_end: "",
  break_kind: "", break_start: "", break_end: "", half_day_point: "middle", half_day_time: "", break_ids: [], half_sessions: null, day_break: null,
};
/** A session's or the whole day's own break. */
type OwnBreak = { break_kind: "none" | "fixed" | "flexible"; break_minutes: number; break_start: string; break_end: string };
type Ses = { start: string; end: string } & OwnBreak;
const NO_BREAK: OwnBreak = { break_kind: "none", break_minutes: 0, break_start: "", break_end: "" };
const toMin = (v: string) => (v ? +v.slice(0, 2) * 60 + +v.slice(3, 5) : 0);
const fromMin = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const span = (a: string, b: string) => (toMin(b) - toMin(a) + 1440) % 1440;
/** Minutes as hours, at most 2 decimals: 410 -> 6.83, 660 -> 11. */
const toHours = (m: number) => Math.round((m / 60) * 100) / 100;
const hrs = (m: number) => `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} m` : ""}`;
/** A fixed break's minutes are its window's length. */
const sesMinutes = (x: OwnBreak) =>(x.break_kind === "fixed" ? span(x.break_start, x.break_end) : x.break_kind === "flexible" ? x.break_minutes : 0);
/** Two halves split at `at` (default the middle), no breaks. */
const splitSessions = (t: Times, at?: string): Ses[] => {
  const mid = at || fromMin(toMin(t.start_time) + Math.floor(span(t.start_time, t.end_time) / 2));
  const blank = { break_kind: "none" as const, break_minutes: 0, break_start: "", break_end: "" };
  return [{ start: t.start_time, end: mid, ...blank }, { start: mid, end: t.end_time, ...blank }];
};
const breakBody = (x: OwnBreak) => ({
  break_kind: x.break_kind, break_minutes: sesMinutes(x),
  // Fixed: its times. Flexible: an optional window it must be taken in (both times, or neither).
  break_start: x.break_kind === "fixed" || (x.break_kind === "flexible" && x.break_start && x.break_end) ? toTime(x.break_start) : null,
  break_end: x.break_kind === "fixed" || (x.break_kind === "flexible" && x.break_start && x.break_end) ? toTime(x.break_end) : null,
});
const sessionsBody = (xs: Ses[]) => xs.map((x) => ({ start: toTime(x.start), end: toTime(x.end), ...breakBody(x) }));
const ownBreakText = (b: OwnBreak) =>
  b.break_kind === "fixed" ? `Fixed ${hhmm(b.break_start)}–${hhmm(b.break_end)}` : b.break_kind === "flexible" ? `Flexible ${b.break_minutes} min${b.break_start && b.break_end ? ` between ${hhmm(b.break_start)}–${hhmm(b.break_end)}` : ""}` : "No break";
type Brk = { id: string; code: string; name: string; paid: boolean; minutes: number; window_start: string | null; window_end: string | null; branch_ids?: string[] };
const brkText = (b: Brk) => `${b.minutes} min, ${b.paid ? "paid" : "unpaid"}${b.window_start ? `, ${hhmm(b.window_start)}–${hhmm(b.window_end)}` : ""}`;
const breakCell = (v: Times | null | undefined) =>
  v?.break_kind ? `Gap ${hhmm(v.break_start)}–${hhmm(v.break_end)}` : v?.day_break ? ownBreakText(v.day_break) : v?.breaks?.length ? v.breaks.map((b: Brk) => b.code).join(", ") : "No break";
const TIME_KEYS = ["start_time", "end_time", "flex_earliest", "flex_latest", "core_start", "core_end", "break_start", "break_end", "half_day_time"];
const opts = (xs: string[]) => xs.map((x) => ({ value: x, label: LABEL[x] ?? x.replace(/_/g, " ") }));
const LABEL: Record<string, string> = {
  fixed: "Fixed times", flexible: "Flexible hours", flexible_core: "Flexible with core hours", split: "Split (two parts)",
  start_date: "Day it starts", end_date: "Day it ends",
  window: "Any time in a window",
  middle: "Middle of the shift", fixed_time: "At a set time", break_start: "When the break starts", sessions: "Custom sessions",
};
const kindLabel = (k?: string) => (k ? LABEL[k] ?? k : "—");

/** Form values → API body: times get seconds, blanks become null. */
// A fixed shift always has its two halves; until edited they follow the shift times, split at the middle.
// A split shift's halves are its two parts; flexible shifts split at the middle.
const halvesOf = (t: Times): Ses[] => t.half_sessions ?? splitSessions(t);
const timesBody = (t: Times) =>
  Object.fromEntries(
    Object.keys(DEFAULT_TIMES).map((k) => [
      k,
      TIME_KEYS.includes(k) ? toTime(t[k])
        : k === "break_kind" ? (t.kind === "split" && t[k]) || null
        : k === "break_ids" ? (t.kind === "split" || t.day_break ? [] : t[k])
        // No own break and no templates means no break: a shift never falls back to the policy set's break.
        : k === "day_break" ? (t.kind === "split" ? null : t.day_break ? breakBody(t.day_break) : t.break_ids?.length ? null : breakBody(NO_BREAK))
        : k === "half_day_point" ? (t.kind === "split" ? "break_start" : "middle")
        : k === "half_day_time" ? null
        : k === "half_sessions" ? (t.kind === "fixed" ? sessionsBody(halvesOf(t)) : null)
        : t[k],
    ]),
  );
const fromVersion = (v: Times | null) => {
  if (!v) return { ...DEFAULT_TIMES };
  const t: Times = Object.fromEntries(Object.keys(DEFAULT_TIMES).map((k) => [k, TIME_KEYS.includes(k) ? hhmm(v[k]) : k === "break_ids" ? (v.breaks ?? []).map((b: Brk) => b.id) : v[k] ?? ""]));
  t.half_sessions = null;
  t.day_break = v.day_break ? { ...v.day_break, break_start: hhmm(v.day_break.break_start), break_end: hhmm(v.day_break.break_end) } : null;
  // Older versions split at a set time: keep that split as the two halves.
  if (!v.half_sessions && v.kind === "fixed" && v.half_day_point === "fixed_time") t.half_sessions = splitSessions(t, hhmm(v.half_day_time));
  if (v.half_sessions) {
    t.half_sessions = v.half_sessions.map((x: Times) => ({ ...x, start: hhmm(x.start), end: hhmm(x.end), break_start: hhmm(x.break_start), break_end: hhmm(x.break_end) }));
  }
  return t;
};

/** Pick-one buttons. */
/** Options turned on in Settings, plus `value` (an older shift may use a type since turned off). */
const allowed = (options: [string, string][], on: string[], value: string, always: string[] = []) =>
  options.filter(([v]) => v === value || on.includes(v) || always.includes(v));

function Chips({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className="chips">
      {options.map(([v, l]) => (
        <button key={v} type="button" className={`chip${value === v ? " on" : ""}`} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

const halfName = (i: number) => `Session ${i + 1}`;

/** One half-day session: its hours and its own break. */
function SessionEditor({ x, i, set }: { x: Ses; i: number; set: (x: Ses) => void }) {
  const f = (k: keyof Ses) => (v: any) => set({ ...x, [k]: v });
  const { breakTypes } = useShiftSettings();
  const work = span(x.start, x.end) - sesMinutes(x);
  return (
    <div className="card" style={{ padding: 14 }}>
      <div className="spread" style={{ marginBottom: 10 }}>
        <b>{halfName(i)}</b>
        <span className="muted small">{work > 0 ? hrs(work) : "—"} to work</span>
      </div>
      <div className="grid2">
        <Field label="From"><TimeInput value={x.start} onChange={(e) => f("start")(e.target.value)} /></Field>
        <Field label="To"><TimeInput value={x.end} onChange={(e) => f("end")(e.target.value)} /></Field>
      </div>
      <div className="row" style={{ gap: 12, marginTop: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
        <Chips value={x.break_kind} onChange={(v) => f("break_kind")(v)}
          options={allowed([["none", "No break"], ["fixed", "Fixed break"], ["flexible", "Flexible break"]], breakTypes, x.break_kind, ["none"])} />
        <BreakTimes x={x} set={(b) => set({ ...x, ...b })} />
      </div>
    </div>
  );
}

/** The minutes of a flexible break, or the window of a fixed one. */
function BreakTimes({ x, set }: { x: OwnBreak; set: (x: OwnBreak) => void }) {
  const f = (k: keyof OwnBreak) => (v: any) => set({ ...x, [k]: v });
  if (x.break_kind === "flexible")
    return (
      <>
        <Field label="Minutes"><input type="number" min={1} value={x.break_minutes} onChange={(e) => f("break_minutes")(Number(e.target.value))} style={{ width: 100 }} /></Field>
        <Field label="Take it between" hint="Leave empty for any time"><TimeInput value={x.break_start} onChange={(e) => f("break_start")(e.target.value)} /></Field>
        <Field label="and"><TimeInput value={x.break_end} onChange={(e) => f("break_end")(e.target.value)} /></Field>
      </>
    );
  if (x.break_kind === "fixed")
    return (
      <>
        <Field label="Break from"><TimeInput value={x.break_start} onChange={(e) => f("break_start")(e.target.value)} /></Field>
        <Field label="Break to"><TimeInput value={x.break_end} onChange={(e) => f("break_end")(e.target.value)} /></Field>
      </>
    );
  return null;
}

// A fixed or split shift that ends at or before it starts runs past midnight.
const withNight = (t: Times): Times => ({ ...t, is_night: t.kind !== "flexible" && t.kind !== "flexible_core" && !!t.start_time && !!t.end_time && t.end_time <= t.start_time });

/**
 * Whether a template fits a shift's branches. Set for the organisation, every template fits. Set per branch, a template
 * fits when it is for every branch, or covers each of the shift's branches (a shift for every branch takes only
 * every-branch templates).
 */
const fits = (b: Brk, shiftBranches: string[], scope: BreakScope) =>
  scope === "organisation" || !b.branch_ids?.length || (shiftBranches.length > 0 && shiftBranches.every((x) => b.branch_ids!.includes(x)));

function TimesForm({ t, set, error, branchIds = [] }: { t: Times; set: (t: Times) => void; error: any; branchIds?: string[] }) {
  const f = (k: string) => (v: any) => set(withNight({ ...t, [k]: v }));
  const brks = useApi<{ items: Brk[] }>("/attendance/break-templates", { state: "active" });
  const { scope, shiftTypes, breakTypes } = useShiftSettings();
  const ids: string[] = t.break_ids ?? [];
  // Templates already on the shift stay listed, so none drops off unseen.
  const offered = (brks.data?.items ?? []).filter((b) => ids.includes(b.id) || fits(b, branchIds, scope));
  const [newTpl, setNewTpl] = useState(false);
  const time = (k: string, label: string) => (
    <Field label={label} name={k} error={error}>
      <TimeInput value={t[k] ?? ""} onChange={(e) => f(k)(e.target.value)} />
    </Field>
  );
  // Stored in minutes, entered in hours.
  const hours = (k: string, label: string) => (
    <Field label={label} name={k} error={error}>
      <input type="number" step={0.5} min={0} value={toHours(t[k])} onChange={(e) => f(k)(Math.round(Number(e.target.value) * 60))} />
    </Field>
  );
  // The full-day break: none, the shift's own (like a half-day session's), or break templates.
  const mode: string = t._mode ?? (t.day_break ? t.day_break.break_kind : ids.length ? "templates" : "none");
  const pickMode = (m: string) =>
    set(m === "templates" ? { ...t, _mode: m, day_break: null }
      : { ...t, _mode: m, day_break: m === "flexible"
        ? { break_minutes: t.day_break?.break_minutes || 60, break_start: "12:00", break_end: "16:00", break_kind: m }
        : { break_minutes: 60, break_start: "13:00", break_end: "14:00", ...t.day_break, break_kind: m } });
  const flexible = t.kind === "flexible" || t.kind === "flexible_core";
  const halves = halvesOf(t);
  const sessionErrors = ["half_sessions", "half_sessions[0]", "half_sessions[1]"].map((k, i) => {
    const msg = error?.field?.(k);
    return msg ? <small key={k} className="err">{i ? `${halfName(i - 1)}: ` : ""}{msg}</small> : null;
  });

  return (
    <>
      <details className="form-section more-opts" open={t.kind !== "fixed"}>
        <summary>Shift type: {({ fixed: "Fixed", flexible: "Flexible", flexible_core: "Flexible + core", split: "Split" } as Record<string, string>)[t.kind] ?? t.kind} (change only for flexible or split shifts)</summary>
        <Field label="" name="kind" error={error}>
          <Chips value={t.kind}
            onChange={(k) => set(withNight({ ...t, kind: k, break_kind: k === "split" ? t.break_kind || "fixed" : "" }))}
            options={allowed([["fixed", "Fixed"], ["flexible", "Flexible"], ["flexible_core", "Flexible + core"], ["split", "Split"]], shiftTypes, t.kind)} />
        </Field>
      </details>

      <div className="form-section">
        <h3>Timing</h3>
        <div className="grid2">
          {time("start_time", "Start")}
          {time("end_time", t.is_night ? "End (next day)" : "End")}
          <Field label="Full day hours" name="required_minutes" error={error}>
            <input type="number" step={0.5} min={0.5} value={toHours(t.required_minutes)} onChange={(e) => set({ ...t, required_minutes: Math.round(Number(e.target.value) * 60) })} />
          </Field>
          {t.is_night && (
            <Field label="Attendance date" name="night_date_rule" error={error}>
              <Select value={t.night_date_rule} onChange={f("night_date_rule")} options={opts(["start_date", "end_date"])} />
            </Field>
          )}
          {flexible && time("flex_earliest", "Earliest start")}
          {flexible && time("flex_latest", "Latest end")}
          {t.kind === "flexible_core" && time("core_start", "Core from")}
          {t.kind === "flexible_core" && time("core_end", "Core to")}
        </div>
      </div>

      <div className="form-section">
        <h3>{t.kind === "split" ? "Gap between parts" : "Breaks"}</h3>
        {t.kind === "split" ? (
          <div className="stack" style={{ gap: 12 }}>
            <Field label="" name="break_kind" error={error}>
              <Chips value={t.break_kind || "fixed"} onChange={f("break_kind")} options={[["fixed", "Fixed time"], ["window", "Any time in a window"]]} />
            </Field>
            <div className="grid2">
              {time("break_start", "From")}
              {time("break_end", "To")}
            </div>
          </div>
        ) : (
          <div className="stack" style={{ gap: 12 }}>
            <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
              <Chips value={mode} onChange={pickMode}
                options={allowed([["none", "No break"], ["fixed", "Fixed break"], ["flexible", "Flexible break"], ["templates", "Break templates"]], breakTypes, mode, ["none"])} />
              {t.day_break && <BreakTimes x={t.day_break} set={(b) => set({ ...t, day_break: b })} />}
            </div>
            {error?.field?.("day_break") && <small className="err">{error.field("day_break")}</small>}
            {mode === "templates" && (
          <Field label="" name="break_ids" error={error}>
            <div className="chips">
              {offered.map((b) => (
                <button key={b.id} type="button" className={`chip${ids.includes(b.id) ? " on" : ""}`} title={brkText(b)}
                  onClick={() => set({ ...t, break_ids: ids.includes(b.id) ? ids.filter((x) => x !== b.id) : [...ids, b.id] })}>
                  {b.name} · {b.minutes} min
                </button>
              ))}
              <button type="button" className="chip" onClick={() => setNewTpl(true)}>+ Template</button>
            </div>
            {scope === "branch" && <small className="muted">Breaks for {branchIds.length ? "this shift's branches" : "every branch"}.</small>}
          </Field>
            )}
            {newTpl && <NewTemplate branchIds={branchIds} onClose={() => setNewTpl(false)} onDone={(b) => { brks.reload(); set({ ...t, _mode: "templates", day_break: null, break_ids: [...ids, b.id] }); }} />}
          </div>
        )}
      </div>

      {t.kind === "fixed" && (
        <details className="form-section more-opts">
          <summary>Half day sessions (the first and second half of the day)</summary>
          <div className="stack" style={{ gap: 12 }}>
            {sessionErrors}
            {halves.map((x, i) => (
              <SessionEditor key={i} x={x} i={i} set={(nx) => set({ ...t, half_sessions: halves.map((y, j) => (j === i ? nx : y)) })} />
            ))}
          </div>
        </details>
      )}

      <details className="form-section">
        <summary className="small muted" style={{ cursor: "pointer" }}>Punch window (how early and late a punch still counts for this shift)</summary>
        <div className="grid2" style={{ marginTop: 12 }}>
          {hours("window_before_min", "Hours before start")}
          {hours("window_after_min", "Hours after end")}
        </div>
      </details>
    </>
  );
}

export default function Shifts() {
  const can = useCan();
  const manage = can("attendance.shift.manage");
  const branches = useBranches();
  const list = useApi<{ items: Shift[] }>("/attendance/shifts");
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [sel, setSel] = useState<Shift | null>(null);
  const bname = (ids: string[]) => (ids?.length ? ids.map((id) => branches.options.find((o) => o.value === id)?.label ?? "—").join(", ") : "All branches");

  return (
    <>
      <PageHead title="Shifts">
        {manage && <Button icon="upload_file" onClick={() => setImporting(true)}>Import</Button>}
        {manage && <Button kind="main" icon="add" onClick={() => setCreating(true)}>New shift</Button>}
      </PageHead>
      <ErrorBox error={list.error} />
      <Card pad={false}>
        <Table
          rows={list.data?.items}
          onRow={setSel}
          empty="No shifts yet."
          cols={[
            { h: "Code", c: (s) => <Code>{s.code}</Code> },
            { h: "Name", c: (s) => s.name },
            { h: "Branch", c: (s) => bname(s.branch_ids) },
            { h: "Kind", c: (s) => kindLabel(s.current?.kind) },
            { h: "Times", c: (s) => (s.current ? `${hhmm(s.current.start_time)}–${hhmm(s.current.end_time)}${s.current.is_night ? " (+1d)" : ""}` : "—") },
            { h: "Hours", c: (s) => (s.current ? `${toHours(s.current.required_minutes)} h` : "—") },
            { h: "Break", c: (s) => breakCell(s.current) },
            { h: "State", c: (s) => <Pill value={s.state} />, filter: ["active"] },
          ]}
        />
      </Card>
      {creating && <CreateShift branches={branches.options} onClose={() => setCreating(false)} onDone={list.reload} />}
      {importing && <ImportShifts onClose={() => setImporting(false)} onDone={list.reload} />}
      {sel && <ShiftDetail shift={sel} manage={manage} branches={branches.options} onClose={() => setSel(null)} onChanged={list.reload} />}
    </>
  );
}

/** Ready-made shifts for "New shift": pick one, then change what differs. */
const SHIFT_PRESETS: { label: string; t: Partial<Times> }[] = [
  { label: "Day 9 am – 6 pm, 1 h lunch", t: { start_time: "09:00", end_time: "18:00", required_minutes: 480, day_break: { break_kind: "fixed", break_minutes: 60, break_start: "13:00", break_end: "14:00" }, _mode: "fixed" } },
  { label: "Shop 10 am – 9 pm, 1 h break", t: { start_time: "10:00", end_time: "21:00", required_minutes: 600, day_break: { break_kind: "flexible", break_minutes: 60, break_start: "13:00", break_end: "16:00" }, _mode: "flexible" } },
  { label: "Morning 6 am – 2 pm", t: { start_time: "06:00", end_time: "14:00", required_minutes: 480, day_break: null, _mode: "none" } },
  { label: "Evening 2 pm – 10 pm", t: { start_time: "14:00", end_time: "22:00", required_minutes: 480, day_break: null, _mode: "none" } },
  { label: "Night 10 pm – 6 am", t: { start_time: "22:00", end_time: "06:00", required_minutes: 480, day_break: null, _mode: "none" } },
];
const hm12 = (v: string) => { const m = toMin(v), h = Math.floor(m / 60) % 12 || 12; return `${h}${m % 60 ? `:${String(m % 60).padStart(2, "0")}` : ""} ${m < 720 ? "am" : "pm"}`; };
/** The shift in one plain sentence. */
function shiftText(t: Times) {
  const brk = t.day_break && t.day_break.break_kind !== "none" ? `, with a ${t.day_break.break_minutes}-minute ${t.day_break.break_kind !== "flexible" ? "break" : t.day_break.break_start && t.day_break.break_end ? `break taken any time between ${hm12(t.day_break.break_start)} and ${hm12(t.day_break.break_end)}` : "break taken any time"}` : "";
  return `${hm12(t.start_time)} to ${hm12(t.end_time)}${t.is_night ? " (ends the next day)" : ""}${brk}. A full day is ${toHours(t.required_minutes)} hours of work; less is a half day or cut as the policy says.`;
}

function CreateShift({ branches, onClose, onDone }: { branches: { value: string; label: string }[]; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const [head, setHead] = useState({ code: "", name: "", branch_ids: [] as string[], valid_from: today() });
  const [t, setT0] = useState<Times>({ ...DEFAULT_TIMES });
  // Code and name follow the times ("0900-1800", "09:00 to 18:00") until HR types their own.
  const [named, setNamed] = useState(false);
  const setT = (n: Times) => {
    setT0(n);
    if (!named && n.start_time && n.end_time) setHead((h) => ({ ...h, code: `${n.start_time.replace(":", "")}-${n.end_time.replace(":", "")}`, name: `${n.start_time} to ${n.end_time}` }));
  };
  const { shiftTypes } = useShiftSettings();
  // A new shift starts on a type the organisation uses (Fixed unless it is turned off).
  useEffect(() => {
    if (!shiftTypes.includes(t.kind)) setT0((x: Times) => withNight({ ...x, kind: shiftTypes[0], break_kind: shiftTypes[0] === "split" ? "fixed" : "" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shiftTypes.join()]);
  const save = () =>
    act.run(() => api("/attendance/shifts", { body: { ...head, ...timesBody(t) } })).then((r) => {
      if (r) {
        onDone();
        onClose();
      }
    });
  return (
    <Modal open wide title="New shift" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="main" disabled={act.busy} onClick={save}>Create</Button></>}>
      <div className="form-section">
        <h3>Start from</h3>
        <div className="preset-row">
          {SHIFT_PRESETS.map((p) => (
            <button key={p.label} type="button" className="preset" onClick={() => setT(withNight({ ...DEFAULT_TIMES, kind: t.kind, ...p.t } as Times))}><b>{p.label}</b></button>
          ))}
        </div>
        <div className="note" role="status">{shiftText(t)}</div>
      </div>
      <div className="grid2 form-section">
        <Field label="Code" name="code" error={act.error} hint="Filled from the times; change it if you like"><input value={head.code} onChange={(e) => { setNamed(true); setHead({ ...head, code: e.target.value }); }} /></Field>
        <Field label="Name" name="name" error={act.error}><input value={head.name} onChange={(e) => { setNamed(true); setHead({ ...head, name: e.target.value }); }} /></Field>
        <Field label="Branches" name="branch_ids" error={act.error}>
          <MultiSelect value={head.branch_ids} onChange={(v) => setHead({ ...head, branch_ids: v })} options={branches} placeholder="All branches" search />
        </Field>
        <Field label="Starts from" name="valid_from" error={act.error}><DateInput value={head.valid_from} onChange={(e) => setHead({ ...head, valid_from: e.target.value })} /></Field>
      </div>
      <TimesForm t={t} set={setT} error={act.error} branchIds={head.branch_ids} />
      <ErrorBox error={act.error} fields={["code", "name", "branch_ids", "valid_from", ...Object.keys(DEFAULT_TIMES)]} />
    </Modal>
  );
}

function ShiftDetail({ shift, manage, branches, onClose, onChanged }: { shift: Shift; manage: boolean; branches: { value: string; label: string }[]; onClose: () => void; onChanged: () => void }) {
  const versions = useApi<{ items: (Times & { id: string; valid_from: string; state: string })[] }>(`/attendance/shifts/${shift.id}/versions`);
  const act = useAction();
  const [doc, setDoc] = useState(shift);
  const [name, setName] = useState(shift.name);
  const [branch, setBranch] = useState<string[]>(shift.branch_ids ?? []);
  const [adding, setAdding] = useState(false);
  const [from, setFrom] = useState(today());
  const [t, setT] = useState<Times>(fromVersion(shift.current));
  const [ask, setAsk] = useState<null | "deactivate" | { discard: string }>(null);
  const refresh = (d?: Shift) => {
    if (d) setDoc(d);
    onChanged();
  };
  const rename = () => act.run(() => api<Shift>(`/attendance/shifts/${doc.id}`, { method: "PATCH", body: { name, branch_ids: branch }, version: doc.version })).then((d) => d && refresh(d));
  const addVersion = () =>
    act.run(() => api(`/attendance/shifts/${doc.id}/versions`, { body: { valid_from: from, ...timesBody(t) } })).then((r) => {
      if (r) {
        setAdding(false);
        versions.reload();
        refresh();
      }
    });
  const setState = (to: "activate" | "deactivate", reason = "") =>
    act.run(() => api<Shift>(`/attendance/shifts/${doc.id}/${to}`, { body: { reason: reason || null }, version: doc.version })).then((d) => {
      if (d) {
        setAsk(null);
        refresh(d);
      }
    });
  const discard = (vid: string, reason: string) =>
    act.run(() => api(`/attendance/shifts/${doc.id}/versions/${vid}/discard`, { body: { reason: reason || null } })).then((r) => {
      if (r) {
        setAsk(null);
        versions.reload();
      }
    });

  return (
    <Modal open wide title={`${doc.code} · ${doc.name}`} onClose={onClose}>
      <div className="stack">
        {manage && (
          <div className="filters">
            <Field label="Name" name="name" error={act.error}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Branches" name="branch_ids" error={act.error}><MultiSelect value={branch} onChange={setBranch} options={branches} placeholder="All branches" search /></Field>
            <Button onClick={rename} disabled={act.busy}>Save</Button>
            {doc.state === "active" ? (
              <Button kind="danger" onClick={() => setAsk("deactivate")}>Deactivate</Button>
            ) : (
              <Button onClick={() => setState("activate")}>Activate</Button>
            )}
          </div>
        )}
        <ErrorBox error={ask ? null : act.error} fields={["name", "branch_ids", "valid_from", ...Object.keys(DEFAULT_TIMES)]} />
        <div className="spread">
          <h3>Versions</h3>
          {manage && !adding && <Button icon="add" onClick={() => setAdding(true)}>New version</Button>}
        </div>
        {adding && (
          <Card title="New version" actions={<><Button onClick={() => setAdding(false)}>Cancel</Button><Button kind="main" disabled={act.busy} onClick={addVersion}>Save version</Button></>}>
            <div className="form-section">
              <Field label="Starts from" name="valid_from" error={act.error}><DateInput value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            </div>
            <TimesForm t={t} set={setT} error={act.error} branchIds={branch} />
          </Card>
        )}
        <Table
          rows={versions.data?.items}
          cols={[
            { h: "From", c: (v) => fmtDate(v.valid_from) },
            { h: "Kind", c: (v) => kindLabel(v.kind) },
            { h: "Times", c: (v) => `${hhmm(v.start_time)}–${hhmm(v.end_time)}` },
            { h: "Required", c: (v) => `${v.required_minutes} min` },
            { h: "Break", c: (v) => breakCell(v) },
            { h: "State", c: (v) => <Pill value={v.state} /> },
            { h: "", c: (v) => manage && v.state === "scheduled" && <Button kind="link" onClick={() => setAsk({ discard: v.id })}>Discard</Button>, right: true },
          ]}
        />
      </div>
      <ReasonDialog
        open={!!ask}
        title={ask === "deactivate" ? "Deactivate shift" : "Discard scheduled version"}
        required={ask === "deactivate"}
        busy={act.busy}
        error={act.error}
        onClose={() => setAsk(null)}
        onConfirm={(r) => (ask === "deactivate" ? setState("deactivate", r) : ask && discard(ask.discard, r))}
      />
    </Modal>
  );
}

// Bulk import: a CSV with one shift per row; each row goes through the normal create call, so the same checks apply.
const IMPORT_COLS = ["code", "name", "branches", "kind", "start_time", "end_time", "hours", "flex_earliest", "flex_latest", "core_start", "core_end", "gap_type", "gap_start", "gap_end", "break_templates", "valid_from"];
const IMPORT_SAMPLE = [
  ["GEN", "General", "", "fixed", "09:00", "18:00", "8", "", "", "", "", "", "", "", "", ""],
  ["NGT", "Night", "CBE;CHN", "fixed", "22:00", "06:00", "8", "", "", "", "", "", "", "", "", ""],
  ["FLX", "Flexible 8 hours", "", "flexible", "09:00", "18:00", "8", "07:00", "21:00", "", "", "", "", "", "", ""],
  ["SPL", "Split", "", "split", "08:00", "20:00", "8", "", "", "", "", "fixed", "13:00", "16:00", "", ""],
];
const csvLine = (xs: string[]) => xs.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(",");
/** Minimal CSV reader: quoted fields, doubled quotes, CRLF. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
type ImpRow = { line: number; v: Record<string, string>; status: "ready" | "ok" | "error"; msg?: string };

function ImportShifts({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const branches = useBranches();
  const brks = useApi<{ items: Brk[] }>("/attendance/break-templates", { state: "active" });
  const [rows, setRows] = useState<ImpRow[] | null>(null);
  const [bad, setBad] = useState("");
  const [busy, setBusy] = useState(false);
  const template = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + [IMPORT_COLS, ...IMPORT_SAMPLE].map(csvLine).join("\r\n")], { type: "text/csv" }));
    a.download = "shift-import-template.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const read = async (file?: File) => {
    setBad("");
    setRows(null);
    if (!file) return;
    const all = parseCsv((await file.text()).replace(/^﻿/, ""));
    const head = (all[0] ?? []).map((h) => h.trim().toLowerCase());
    const missing = ["code", "name", "kind", "start_time", "end_time", "hours"].filter((c) => !head.includes(c));
    if (missing.length) return setBad(`Missing columns: ${missing.join(", ")}. Download the template for the layout.`);
    if (all.length < 2) return setBad("The file has no rows under the header.");
    if (all.length > 501) return setBad("Up to 500 shifts per file.");
    setRows(all.slice(1).map((r, i) => ({ line: i + 2, v: Object.fromEntries(head.map((h, j) => [h, (r[j] ?? "").trim()])), status: "ready" })));
  };
  // CSV row → create body; throws a readable message for codes that don't match.
  const body = (v: Record<string, string>) => {
    const codes = (s: string) => s.split(/[;|]/).map((x) => x.trim().toUpperCase()).filter(Boolean);
    const branch_ids = codes(v.branches ?? "").map((c) => {
      const b = branches.data?.items.find((i) => (i.short_code ?? i.code ?? "").toUpperCase() === c);
      if (!b) throw new Error(`Unknown branch ${c}`);
      return b.id;
    });
    const break_ids = codes(v.break_templates ?? "").map((c) => {
      const b = brks.data?.items.find((i) => i.code.toUpperCase() === c);
      if (!b) throw new Error(`Unknown break template ${c}`);
      return b.id;
    });
    const hours = Number(v.hours);
    if (!(hours > 0)) throw new Error("Hours must be a number above 0");
    const kind = (v.kind || "fixed").toLowerCase();
    const t = withNight({
      ...DEFAULT_TIMES, kind, start_time: v.start_time, end_time: v.end_time, required_minutes: Math.round(hours * 60),
      flex_earliest: v.flex_earliest ?? "", flex_latest: v.flex_latest ?? "", core_start: v.core_start ?? "", core_end: v.core_end ?? "",
      break_kind: kind === "split" ? (v.gap_type || "fixed").toLowerCase() : "", break_start: v.gap_start ?? "", break_end: v.gap_end ?? "", break_ids,
    });
    return { code: v.code, name: v.name, branch_ids, valid_from: v.valid_from || today(), ...timesBody(t) };
  };
  const run = async () => {
    if (!rows) return;
    setBusy(true);
    const out = [...rows];
    for (let i = 0; i < out.length; i++) {
      if (out[i].status === "ok") continue;
      try {
        await api("/attendance/shifts", { body: body(out[i].v) });
        out[i] = { ...out[i], status: "ok", msg: undefined };
      } catch (e) {
        const msg = e instanceof ApiError && e.errors.length ? e.errors.map((f) => `${f.field}: ${f.message}`).join("; ") : (e as Error).message;
        out[i] = { ...out[i], status: "error", msg };
      }
      setRows([...out]);
    }
    setBusy(false);
    if (out.some((r) => r.status === "ok")) onDone();
  };
  const ok = rows?.filter((r) => r.status === "ok").length ?? 0;
  const failed = rows?.filter((r) => r.status === "error").length ?? 0;
  return (
    <Modal open wide title="Import shifts" onClose={onClose}
      footer={<><Button onClick={onClose}>Close</Button>{rows && <Button kind="main" disabled={busy || ok === rows.length} onClick={run}>{busy ? "Importing…" : failed ? "Retry failed rows" : `Import ${rows.length} shifts`}</Button>}</>}>
      <div className="stack">
        <div className="row">
          <Button icon="download" onClick={template}>Download template</Button>
          <label className="btn">
            <Icon name="upload_file" /> Choose CSV file
            <input type="file" accept=".csv,text/csv" hidden onChange={(e) => { read(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
        </div>
        <p className="muted small">
          One shift per row. kind: fixed, flexible, flexible_core or split. branches and break_templates: codes separated by ; (blank = all branches / no break).
          Flexible shifts need flex_earliest and flex_latest; split shifts need gap_start and gap_end. valid_from blank = today. From Excel, use Save as → CSV.
        </p>
        {bad && <div className="alert error">{bad}</div>}
        {rows && (
          <>
            {(ok > 0 || failed > 0) && <p className="small">{ok} imported{failed ? `, ${failed} failed` : ""}.</p>}
            <Table name="shift-import" search={false} fill={false} rows={rows}
              cols={[
                { h: "Line", c: (r) => r.line },
                { h: "Code", c: (r) => r.v.code },
                { h: "Name", c: (r) => r.v.name },
                { h: "Kind", c: (r) => r.v.kind },
                { h: "Times", c: (r) => `${r.v.start_time}–${r.v.end_time}` },
                { h: "Result", c: (r) => <><Pill value={r.status === "ok" ? "imported" : r.status} />{r.msg && <div className="err small">{r.msg}</div>}</> },
              ]} />
          </>
        )}
      </div>
    </Modal>
  );
}
